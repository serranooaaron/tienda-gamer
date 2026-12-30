// Botón de arrepentimiento (Ley 24.240, art. 34, y Resolución 424/2020 de la Secretaría de
// Comercio Interior): el comprador puede revocar la compra dentro de los 10 días corridos desde
// que recibe el producto o desde la compra, lo que ocurra después.
// La tienda no registra la fecha de entrega, así que acepta pedidos de compras de los últimos
// 30 días: cubre la entrega más tardía razonable y la tienda revisa la fecha caso por caso.
import crypto from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import { cancelOrder } from "./payments.service.js";
import User from "../models/user.model.js";
import { audit, auditTwice, readOperation } from "./transfer.service.js";
import { appUrl, mailer } from "../utils/mailer.js";
import { sendRefundEmail, sendWithdrawalEmail, withdrawalStaffEmail } from "../utils/orderEmails.js";
import { STAFF_ROLES } from "../utils/roles.js";
import { wasDispatched } from "../utils/shipping.js";

export const WITHDRAWAL_WINDOW_DAYS = 30;
export const WITHDRAWAL_REASON_MAX = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const WITHDRAWABLE = ["pendiente", "por-confirmar", "pagada"];

export class WithdrawalError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

// Número de trámite que la norma pide informar al comprador (ARR- y 8 caracteres).
const newWithdrawalCode = () => `ARR-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

const windowStart = (now) => new Date(now.getTime() - WITHDRAWAL_WINDOW_DAYS * DAY_MS);

// Compras propias que todavía se pueden revocar, de la más nueva a la más vieja.
export const withdrawableOrders = (userId, now = new Date()) =>
  Order.find({
    user: userId,
    status: mongoose.trusted({ $in: WITHDRAWABLE }),
    "withdrawal.code": null,
    createdAt: mongoose.trusted({ $gte: windowStart(now) }),
  })
    .sort({ createdAt: -1 })
    .limit(20)
    .lean();

// Pedidos ya hechos por el usuario, para mostrarle el número de trámite otra vez.
export const userWithdrawals = (userId) =>
  Order.find({ user: userId, "withdrawal.code": mongoose.trusted({ $ne: null }) })
    .sort({ "withdrawal.requestedAt": -1 })
    .limit(20)
    .lean();

const byTransfer = (order) => order.payment?.provider === "transferencia";
const sentReceipt = (order) => byTransfer(order) && Boolean(order.transfer?.receipts?.length || order.transfer?.operationNumber);

// Número de la transferencia de vuelta, con el mismo formato que el del comprobante.
const readReference = (value) => {
  let reference = null;
  try {
    reference = readOperation(value);
  } catch (error) {
    throw new WithdrawalError(error.status, error.message, { field: "operationNumber" });
  }
  if (!reference) throw new WithdrawalError(400, "Escribí el número de operación de la transferencia que hiciste", { field: "operationNumber" });
  return reference;
};

const readReason = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") throw new WithdrawalError(400, "El motivo tiene que ser un texto");
  const reason = value.trim();
  if (reason.length > WITHDRAWAL_REASON_MAX) throw new WithdrawalError(400, `El motivo puede tener hasta ${WITHDRAWAL_REASON_MAX} caracteres`);
  return reason || null;
};

// Registra el arrepentimiento de una compra propia. La actualización es condicional (estado,
// plazo y que no tenga ya un pedido), así un doble envío no genera dos trámites.
// Una compra pendiente de pago se cancela en el acto y devuelve su stock; una pagada queda
// marcada para que la tienda gestione el reintegro.
export const requestWithdrawal = async ({ orderId, userId, reason, now = new Date() }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new WithdrawalError(404, "Compra no encontrada");
  const cleanReason = readReason(reason);
  const code = newWithdrawalCode();

  const order = await Order.findOneAndUpdate(
    {
      _id: orderId,
      user: userId,
      status: mongoose.trusted({ $in: WITHDRAWABLE }),
      "withdrawal.code": null,
      createdAt: mongoose.trusted({ $gte: windowStart(now) }),
    },
    { $set: { withdrawal: { code, requestedAt: now, reason: cleanReason } } },
    { returnDocument: "after" },
  ).lean();

  if (!order) {
    // Se explica por qué no se pudo, sin revelar compras ajenas.
    const own = await Order.findOne({ _id: orderId, user: userId }).lean();
    if (!own) throw new WithdrawalError(404, "Compra no encontrada");
    if (own.withdrawal?.code) throw new WithdrawalError(409, `Ya pediste el arrepentimiento de esta compra (trámite ${own.withdrawal.code})`, { code: own.withdrawal.code });
    if (own.status === "cancelada") throw new WithdrawalError(409, "Esta compra ya está cancelada");
    throw new WithdrawalError(409, `Pasaron más de ${WITHDRAWAL_WINDOW_DAYS} días desde la compra: el plazo de 10 días desde la entrega ya venció`);
  }

  // Sin pagar (o con el comprobante sin revisar) se cancela en el acto. Si ya mandó el
  // comprobante, la tienda devuelve la transferencia si se acreditó. También cuenta un envío
  // rechazado: la compra volvió a "pendiente", pero el comprador pudo haber transferido igual
  // (por ejemplo, si el archivo no se leía).
  const wasSubmitted = sentReceipt(order);
  const cancelled = ["pendiente", "por-confirmar"].includes(order.status)
    ? Boolean(await cancelOrder(order._id, ["pendiente", "por-confirmar"], "arrepentimiento"))
    : false;
  try {
    await sendWithdrawalEmail(order, { code, cancelled, wasSubmitted });
  } catch (error) {
    // El pedido ya quedó registrado y el número se muestra en pantalla: un email que falla no lo deshace.
    console.error("No se pudo enviar el email de arrepentimiento:", error.message);
  }
  // Con plata para devolver, la tienda se entera por email. Sale después de responder: la compra
  // también queda en la lista del panel.
  if (!cancelled || wasSubmitted) {
    notifyStaff(order, { cancelled }).catch((error) => console.error(`No se pudo avisar el arrepentimiento de ${order.code}: ${error.message}`));
  }
  return { code, cancelled, orderCode: order.code, wasSubmitted, byTransfer: byTransfer(order) };
};

// ----- Devolución del pago, del lado de la tienda.

const PERSON = "first_name last_name email";

// Un email que falla no frena a los otros.
const notifyStaff = async (order, { cancelled }) => {
  const staff = await User.find({ role: mongoose.trusted({ $in: STAFF_ROLES }) }).select(PERSON).lean();
  await Promise.all(staff.map((person) => mailer.send({
    to: person.email,
    name: `${person.first_name} ${person.last_name}`,
    ...withdrawalStaffEmail({ order, user: person, base: appUrl(), unconfirmed: cancelled }),
  }).catch((error) => console.error(`No se pudo avisar el arrepentimiento de ${order.code}: ${error.message}`))));
};

// Falta resolver la devolución: la compra sigue pagada, o se canceló con un comprobante que nadie
// llegó a confirmar (la plata pudo haber entrado). Sale de los datos de la compra, sin un estado
// aparte: así también aparecen los pedidos anteriores a esta lista.
export const awaitsRefund = (order) => Boolean(order.withdrawal?.code) && !order.withdrawal.refund
  && (order.status === "pagada" || (order.status === "cancelada" && order.cancelReason === "arrepentimiento" && sentReceipt(order)));

export const REFUND_LIST_LIMIT = 50;
export const pendingWithdrawals = async () => {
  const orders = await Order.find({
    "withdrawal.code": mongoose.trusted({ $type: "string" }),
    "withdrawal.refund": null,
    $or: [
      { status: "pagada" },
      {
        status: "cancelada",
        cancelReason: "arrepentimiento",
        "payment.provider": "transferencia",
        $or: [
          { "transfer.receipts.0": mongoose.trusted({ $exists: true }) },
          { "transfer.operationNumber": mongoose.trusted({ $type: "string" }) },
        ],
      },
    ],
  })
    .select("code user status total payment.provider payment.id shipping.status withdrawal")
    .sort({ "withdrawal.requestedAt": 1 })
    .limit(REFUND_LIST_LIMIT)
    .populate("user", PERSON)
    .lean();
  return orders.map((order) => ({
    orderId: order._id,
    code: order.code,
    customer: order.user ? `${order.user.first_name} ${order.user.last_name}` : "Cuenta borrada",
    amount: order.total,
    withdrawalCode: order.withdrawal.code,
    requestedAt: order.withdrawal.requestedAt,
    byTransfer: byTransfer(order),
    unconfirmed: order.status === "cancelada",
    dispatched: wasDispatched(order),
  }));
};

// Registra que la transferencia se devolvió o, si nadie la había confirmado, que nunca se
// acreditó. Con Mercado Pago no hace falta: el aviso del reintegro lo registra (applyPayment).
// Una compra pagada se cancela y repone el stock en la misma operación que guarda la devolución:
// dos registros a la vez no la aplican dos veces.
export const registerRefund = async ({ orderId, actor, credited, operationNumber, ip }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new WithdrawalError(404, "Compra no encontrada");
  if (typeof credited !== "boolean") throw new WithdrawalError(400, "Indicá si la transferencia se había acreditado");
  const order = await Order.findById(orderId).lean();
  if (!order) throw new WithdrawalError(404, "Compra no encontrada");
  if (!order.withdrawal?.code) throw new WithdrawalError(409, "Esta compra no tiene un arrepentimiento pedido");
  if (!awaitsRefund(order)) throw new WithdrawalError(409, "La devolución de esta compra ya está resuelta");
  if (!byTransfer(order)) throw new WithdrawalError(409, "Esta compra se pagó con Mercado Pago: devolvé el pago desde ahí y se registra sola");
  const paid = order.status === "pagada";
  if (!credited && paid) throw new WithdrawalError(409, "El pago de esta compra ya estaba confirmado: hay que devolverlo");

  const reference = credited ? readReference(operationNumber) : null;
  const refund = { at: new Date(), credited, amount: credited ? order.total : 0, reference, byEmail: actor.email };
  const updated = paid
    ? await cancelOrder(order._id, ["pagada"], "arrepentimiento", { "withdrawal.refund": null }, { "withdrawal.refund": refund, "payment.status": "refunded", "payment.updatedAt": refund.at })
    : await Order.findOneAndUpdate(
      { _id: order._id, status: "cancelada", "withdrawal.refund": null },
      { $set: { "withdrawal.refund": refund } },
      { returnDocument: "after" },
    ).lean();
  if (!updated) throw new WithdrawalError(409, "Otra persona ya registró la devolución. Recargá la página");

  sendRefundEmail(updated).catch((error) => console.error(`No se pudo avisar la devolución de ${updated.code}: ${error.message}`));
  await auditTwice(`registrar la devolución de ${updated.code}`, () => audit(actor, credited ? "pago.devuelto" : "pago.sin-acreditar", updated, {
    before: order.status,
    after: credited ? `devuelto: ${reference}` : "no se acreditó",
    ip,
  }));
  return updated;
};
