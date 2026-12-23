// Botón de arrepentimiento (Ley 24.240, art. 34, y Resolución 424/2020 de la Secretaría de
// Comercio Interior): el comprador puede revocar la compra dentro de los 10 días corridos desde
// que recibe el producto o desde la compra, lo que ocurra después.
// La tienda no registra la fecha de entrega, así que acepta pedidos de compras de los últimos
// 30 días: cubre la entrega más tardía razonable y la tienda revisa la fecha caso por caso.
import crypto from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import { cancelOrder } from "./payments.service.js";
import { sendWithdrawalEmail } from "../utils/orderEmails.js";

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
  const wasSubmitted = order.status === "por-confirmar"
    || (order.payment?.provider === "transferencia" && Boolean(order.transfer?.receipts?.length || order.transfer?.operationNumber));
  const cancelled = ["pendiente", "por-confirmar"].includes(order.status)
    ? Boolean(await cancelOrder(order._id, ["pendiente", "por-confirmar"], "arrepentimiento"))
    : false;
  try {
    await sendWithdrawalEmail(order, { code, cancelled, wasSubmitted });
  } catch (error) {
    // El pedido ya quedó registrado y el número se muestra en pantalla: un email que falla no lo deshace.
    console.error("No se pudo enviar el email de arrepentimiento:", error.message);
  }
  return { code, cancelled, orderCode: order.code };
};
