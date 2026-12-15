// Pago por transferencia bancaria.
//
// 1. Checkout: la orden nace "pendiente", con una copia de los datos de la cuenta y 48 horas
//    para transferir y mandar el comprobante (el stock queda reservado ese tiempo).
// 2. submitTransfer: el comprador manda el comprobante y/o el número de operación (al menos uno).
//    La orden pasa a "por-confirmar" y ya no vence por tiempo.
// 3. confirmTransfer: ventas o el administrador ve la plata en la cuenta y la confirma: la
//    orden queda "pagada", el envío pasa a "preparando" y sale el email de compra confirmada.
//    rejectTransfer: vuelve a "pendiente" con el motivo y 24 horas para mandar otro comprobante.
// Una compra sin pagar nunca llega a la cola de despacho: /admin/envios solo lista las pagadas.
import crypto from "node:crypto";
import mongoose from "mongoose";
import AuditLog from "../models/auditLog.model.js";
import Order from "../models/order.model.js";
import Receipt, { RECEIPT_RETENTION_DAYS } from "../models/receipt.model.js";
import User from "../models/user.model.js";
import { STAFF_ROLES } from "../utils/roles.js";
import { sendOrderPaidEmail } from "../utils/orderEmails.js";
import { transferReceivedEmail, transferRejectedEmail, transferToReviewEmail } from "../utils/transferEmails.js";
import { appUrl, mailer } from "../utils/mailer.js";

export const TRANSFER_HOURS = 48;
export const RESUBMIT_HOURS = 24;
// Comprobantes guardados por compra, sumando los de envíos rechazados.
export const MAX_RECEIPTS_PER_ORDER = 6;
const OPERATION_FORMAT = /^[A-Za-z0-9-]{4,30}$/;
const REASON_MIN = 5;
const REASON_MAX = 300;

export class TransferError extends Error {
  constructor(status, message, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const hoursFromNow = (hours, now = Date.now()) => new Date(now + hours * 60 * 60 * 1000);

// Lo que se guarda en la orden al crearla con transferencia.
export const newTransfer = (account, now = Date.now()) => ({
  bank: { holder: account.holder, bankName: account.bankName, cbu: account.cbu, alias: account.alias, cuit: account.cuit },
  deadline: hoursFromNow(TRANSFER_HOURS, now),
});

// Los comprobantes de una compra cerrada (pagada o cancelada) se borran solos a los 90 días.
export const closeReceipts = (orderId) => Receipt.updateMany(
  { order: orderId, deleteAfter: null },
  { $set: { deleteAfter: new Date(Date.now() + RECEIPT_RETENTION_DAYS * 24 * 60 * 60 * 1000) } },
);

const sendQuietly = (label, promise) => promise.catch((error) => console.error(`No se pudo enviar ${label}: ${error.message}`));

const readOperation = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim().replace(/\s+/g, "") : "";
  if (!OPERATION_FORMAT.test(text)) throw new TransferError(400, "El número de operación tiene entre 4 y 30 letras, números o guiones", "operationNumber");
  return text;
};

// Avisa a ventas y al administrador que hay un comprobante para revisar.
const notifyStaff = async (order) => {
  const staff = await User.find({ role: mongoose.trusted({ $in: STAFF_ROLES }) }).select("first_name last_name email").lean();
  const base = appUrl();
  await Promise.all(staff.map((person) => sendQuietly(`el aviso del comprobante de ${order.code} a ${person.email}`, mailer.send({
    to: person.email,
    name: `${person.first_name} ${person.last_name}`,
    ...transferToReviewEmail({ order, user: person, base }),
  }))));
};

const buyerOf = (order) => User.findById(order.user).select("first_name last_name email").lean();

export const submitTransfer = async ({ orderId, userId, files = [], operationNumber }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const operation = readOperation(operationNumber);
  if (!operation && !files.length) {
    throw new TransferError(400, "Mandá el comprobante o escribí el número de operación (mejor los dos)", "receipts");
  }

  const order = await Order.findOne({ _id: orderId, user: userId }).lean();
  if (!order) throw new TransferError(404, "Compra no encontrada");
  if (order.payment?.provider !== "transferencia") throw new TransferError(409, "Esta compra se paga con Mercado Pago");
  if (order.status === "por-confirmar") throw new TransferError(409, "Ya recibimos tu comprobante: lo estamos revisando");
  if (order.status !== "pendiente") throw new TransferError(409, "Esta compra ya no espera un pago");
  if (order.transfer.deadline < new Date()) throw new TransferError(409, "Venció el plazo para mandar el comprobante y la compra se va a cancelar. Si ya transferiste, escribinos");
  if (order.transfer.receipts.length + files.length > MAX_RECEIPTS_PER_ORDER) {
    throw new TransferError(400, `Esta compra ya tiene ${order.transfer.receipts.length} comprobantes. Escribinos si necesitás mandar otro`, "receipts");
  }

  const now = new Date();
  const stored = await Promise.all(files.map((file) => Receipt.create({
    order: order._id,
    user: order.user,
    contentType: file.mimetype,
    size: file.size,
    sha256: crypto.createHash("sha256").update(file.buffer).digest("hex"),
    data: file.buffer,
  })));

  // El mismo número de operación o el mismo archivo en otra compra: puede ser un comprobante reusado.
  const [sameOperation, sameFiles] = await Promise.all([
    operation ? Order.find({ _id: mongoose.trusted({ $ne: order._id }), "transfer.operationNumber": operation }).select("code").lean() : [],
    stored.length ? Receipt.find({ sha256: mongoose.trusted({ $in: stored.map((receipt) => receipt.sha256) }), order: mongoose.trusted({ $ne: order._id }) }).select("order").lean() : [],
  ]);
  const otherOrders = sameFiles.length ? await Order.find({ _id: mongoose.trusted({ $in: sameFiles.map((receipt) => receipt.order) }) }).select("code").lean() : [];
  const duplicates = [...new Set([...sameOperation, ...otherOrders].map((other) => other.code))];

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, user: userId, status: "pendiente", "payment.provider": "transferencia" },
    {
      $set: {
        status: "por-confirmar",
        "transfer.submittedAt": now,
        "transfer.duplicates": duplicates,
        "transfer.rejectReason": null,
        ...(operation ? { "transfer.operationNumber": operation } : {}),
      },
      $push: { "transfer.receipts": { $each: stored.map((receipt) => ({ receipt: receipt._id, contentType: receipt.contentType, size: receipt.size, sha256: receipt.sha256, uploadedAt: now })) } },
    },
    { returnDocument: "after" },
  ).lean();
  if (!updated) {
    // Otro envío ganó (doble clic) o la compra cambió en el medio: los archivos no quedan sueltos.
    await Receipt.deleteMany({ _id: mongoose.trusted({ $in: stored.map((receipt) => receipt._id) }) });
    throw new TransferError(409, "Ya recibimos tu comprobante: lo estamos revisando");
  }

  const buyer = await buyerOf(updated);
  if (buyer) {
    sendQuietly(`el email de comprobante recibido de ${updated.code}`, mailer.send({
      to: buyer.email,
      name: `${buyer.first_name} ${buyer.last_name}`,
      ...transferReceivedEmail({ order: updated, user: buyer, base: appUrl() }),
    }));
  }
  notifyStaff(updated).catch((error) => console.error(`No se pudo avisar el comprobante de ${updated.code}: ${error.message}`));
  return updated;
};

const audit = (actor, action, order, { before, after, ip }) => AuditLog.create({
  action,
  actor: actor.id,
  actorEmail: actor.email,
  target: { kind: "compra", id: order._id, label: order.code },
  before,
  after,
  ip: ip ? String(ip).slice(0, 64) : null,
});

// Ventas o el administrador vio la plata en la cuenta.
export const confirmTransfer = async ({ orderId, actor, ip }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const order = await Order.findById(orderId).lean();
  if (!order || order.payment?.provider !== "transferencia") throw new TransferError(404, "Compra no encontrada");
  if (order.status !== "por-confirmar") throw new TransferError(409, "Esta compra no tiene un comprobante esperando confirmación");

  const now = new Date();
  const startShipping = order.shipping
    ? { set: { "shipping.status": "preparando" }, push: { $push: { "shipping.events": { status: "preparando", at: now } } } }
    : { set: {}, push: {} };
  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: "por-confirmar" },
    {
      $set: {
        status: "pagada",
        "payment.status": "approved",
        "payment.method": "transferencia",
        "payment.id": order.transfer.operationNumber ?? null,
        "payment.updatedAt": now,
        "transfer.reviewedAt": now,
        "transfer.reviewedByEmail": actor.email,
        ...startShipping.set,
      },
      ...startShipping.push,
    },
    { returnDocument: "after" },
  ).lean();
  if (!updated) throw new TransferError(409, "Otra persona ya revisó esta compra. Recargá la página");

  await Promise.all([
    audit(actor, "pago.confirmado", updated, { before: "por-confirmar", after: "pagada", ip }),
    closeReceipts(updated._id),
  ]);
  sendQuietly(`el email de compra confirmada de ${updated.code}`, sendOrderPaidEmail(updated));
  return updated;
};

// El comprobante no corresponde (otra cuenta, otro monto, ilegible): vuelve a pendiente con el motivo.
export const rejectTransfer = async ({ orderId, actor, reason, ip }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const text = typeof reason === "string" ? reason.trim().replace(/\s+/g, " ") : "";
  if (text.length < REASON_MIN || text.length > REASON_MAX) {
    throw new TransferError(400, `Contale al comprador qué falta, entre ${REASON_MIN} y ${REASON_MAX} caracteres`, "reason");
  }
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: "por-confirmar", "payment.provider": "transferencia" },
    {
      $set: {
        status: "pendiente",
        "transfer.rejectReason": text,
        "transfer.deadline": hoursFromNow(RESUBMIT_HOURS, now.getTime()),
        "transfer.submittedAt": null,
        "transfer.reviewedAt": now,
        "transfer.reviewedByEmail": actor.email,
      },
    },
    { returnDocument: "after" },
  ).lean();
  if (!updated) {
    const exists = await Order.exists({ _id: orderId, "payment.provider": "transferencia" });
    if (!exists) throw new TransferError(404, "Compra no encontrada");
    throw new TransferError(409, "Esta compra no tiene un comprobante esperando confirmación");
  }

  await audit(actor, "pago.rechazado", updated, { before: "por-confirmar", after: `pendiente: ${text}`.slice(0, 200), ip });
  const buyer = await buyerOf(updated);
  if (buyer) {
    sendQuietly(`el email de comprobante rechazado de ${updated.code}`, mailer.send({
      to: buyer.email,
      name: `${buyer.first_name} ${buyer.last_name}`,
      ...transferRejectedEmail({ order: updated, user: buyer, base: appUrl() }),
    }));
  }
  return updated;
};

// Cola del panel de ventas: comprobantes esperando revisión, los más viejos primero.
export const TRANSFER_QUEUE_LIMIT = 50;
export const transferQueue = () => Order.find({ status: "por-confirmar" })
  .sort({ createdAt: 1 })
  .limit(TRANSFER_QUEUE_LIMIT)
  .populate("user", "first_name last_name email")
  .lean();

// Un comprobante para mostrar, si quien lo pide puede verlo (la compra es suya, o es de la tienda).
export const findReceipt = async ({ orderId, receiptId, user, staff }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId) || !mongoose.Types.ObjectId.isValid(receiptId)) return { status: 404 };
  const order = await Order.findById(orderId).select("code user transfer.receipts").lean();
  if (!order || (!staff && order.user.toString() !== user.id)) return { status: 404 };
  const listed = order.transfer?.receipts?.findIndex((item) => item.receipt.toString() === receiptId) ?? -1;
  if (listed < 0) return { status: 404 };
  const receipt = await Receipt.findOne({ _id: receiptId, order: order._id }).lean();
  // Listado en la compra pero ya borrado: pasaron los 90 días.
  if (!receipt) return { status: 410 };
  return { status: 200, receipt, name: `comprobante-${order.code}-${listed + 1}` };
};
