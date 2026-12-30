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

export const readOperation = (value) => {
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

// La compra propia que todavía espera el comprobante, o el error que corresponde. Se usa antes de
// recibir los archivos (así nadie llena la memoria del servidor con cargas a compras ajenas o
// inexistentes) y otra vez al guardarlos, con la cantidad real de archivos.
export const findSubmittableOrder = async ({ orderId, userId, fileCount = 0 }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const order = await Order.findOne({ _id: orderId, user: userId }).lean();
  if (!order) throw new TransferError(404, "Compra no encontrada");
  if (order.payment?.provider !== "transferencia") throw new TransferError(409, "Esta compra se paga con Mercado Pago");
  if (order.status === "por-confirmar") throw new TransferError(409, "Ya recibimos tu comprobante: lo estamos revisando");
  if (order.status !== "pendiente") throw new TransferError(409, "Esta compra ya no espera un pago");
  if (order.transfer.deadline < new Date()) throw new TransferError(409, "Venció el plazo para mandar el comprobante y la compra se va a cancelar. Si ya transferiste, escribinos");
  if (order.transfer.receipts.length + fileCount > MAX_RECEIPTS_PER_ORDER) {
    throw new TransferError(400, `Esta compra ya tiene ${order.transfer.receipts.length} comprobantes. Escribinos si necesitás mandar otro`, "receipts");
  }
  return order;
};

// Otras compras con el mismo número de operación o alguno de los mismos archivos. Se busca en las
// compras (no en los archivos guardados, que se borran a los 90 días) y se vuelve a calcular al
// revisar: dos compras que mandan el mismo número a la vez no se ven entre sí al guardarlo.
export const findDuplicates = async ({ orderId, operationNumber, hashes = [] }) => {
  const conditions = [
    ...(operationNumber ? [{ "transfer.operationNumber": operationNumber }] : []),
    ...(hashes.length ? [{ "transfer.receipts.sha256": mongoose.trusted({ $in: hashes }) }] : []),
  ];
  if (!conditions.length) return [];
  const others = await Order.find({ _id: mongoose.trusted({ $ne: orderId }), $or: conditions })
    .select("code").sort({ createdAt: 1 }).limit(20).lean();
  return [...new Set(others.map((other) => other.code))];
};

const duplicatesOf = (order) => findDuplicates({
  orderId: order._id,
  operationNumber: order.transfer?.operationNumber,
  hashes: (order.transfer?.receipts ?? []).map((item) => item.sha256),
});

export const submitTransfer = async ({ orderId, userId, files = [], operationNumber }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const operation = readOperation(operationNumber);
  if (!operation && !files.length) {
    throw new TransferError(400, "Mandá el comprobante o escribí el número de operación (mejor los dos)", "receipts");
  }

  const order = await findSubmittableOrder({ orderId, userId, fileCount: files.length });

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
  // Se miran todos los archivos de la compra, también los que quedaron de un envío rechazado.
  const hashes = [...order.transfer.receipts.map((item) => item.sha256), ...stored.map((receipt) => receipt.sha256)];
  const duplicates = await findDuplicates({ orderId: order._id, operationNumber: operation, hashes });

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, user: userId, status: "pendiente", "payment.provider": "transferencia" },
    {
      $set: {
        status: "por-confirmar",
        "transfer.submittedAt": now,
        "transfer.duplicates": duplicates,
        "transfer.rejectReason": null,
        // Sin número en este envío no queda el de uno rechazado: terminaría en el pago confirmado.
        "transfer.operationNumber": operation,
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

export const audit = (actor, action, order, { before, after, ip }) => AuditLog.create({
  action,
  actor: actor.id,
  actorEmail: actor.email,
  target: { kind: "compra", id: order._id, label: order.code },
  before,
  after,
  ip: ip ? String(ip).slice(0, 64) : null,
});

// Lo que sigue a confirmar o rechazar (el registro, el plazo de los comprobantes y el email) ya
// no puede deshacer la revisión: si una tarea falla, las otras se hacen igual y la respuesta es
// la de la revisión hecha. El registro se reintenta una vez; el plazo de los comprobantes lo
// completa closeForgottenReceipts si queda sin poner.
const quietly = (label, task) => Promise.resolve().then(task).catch((error) => console.error(`No se pudo ${label}: ${error.message}`));
export const auditTwice = (label, write) => quietly(label, () => write().catch(() => write()));

// La pantalla de revisión manda la fecha del envío que muestra. Si el comprador mandó otro
// comprobante después (por ejemplo, tras un rechazo), no coincide y la pestaña vieja no puede
// confirmar ni rechazar lo que no vio.
const STALE_REVIEW = "El comprador mandó otro comprobante desde que abriste esta página. Recargala y revisá el nuevo";
const readSubmission = (value) => {
  const date = typeof value === "string" && value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) throw new TransferError(400, "Recargá la página y revisá el comprobante de nuevo", "submittedAt");
  return date;
};
const sameSubmission = (order, submittedAt) => order.transfer?.submittedAt
  && new Date(order.transfer.submittedAt).getTime() === submittedAt.getTime();

// Ventas o el administrador vio la plata en la cuenta.
export const confirmTransfer = async ({ orderId, actor, ip, submittedAt }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const reviewed = readSubmission(submittedAt);
  const order = await Order.findById(orderId).lean();
  if (!order || order.payment?.provider !== "transferencia") throw new TransferError(404, "Compra no encontrada");
  if (order.withdrawal?.code) throw new TransferError(409, "El comprador pidió el arrepentimiento: no se confirma el pago");
  if (order.status !== "por-confirmar") throw new TransferError(409, "Esta compra no tiene un comprobante esperando confirmación");
  if (!sameSubmission(order, reviewed)) throw new TransferError(409, STALE_REVIEW);

  const now = new Date();
  const startShipping = order.shipping
    ? { set: { "shipping.status": "preparando" }, push: { $push: { "shipping.events": { status: "preparando", at: now } } } }
    : { set: {}, push: {} };
  const updated = await Order.findOneAndUpdate(
    // El arrepentimiento se registra antes de cancelar la compra: si llega en el medio, no se confirma.
    { _id: order._id, status: "por-confirmar", "transfer.submittedAt": reviewed, "withdrawal.code": null },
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
  if (!updated) {
    const current = await Order.findById(order._id).select("status withdrawal transfer.submittedAt").lean();
    if (current?.withdrawal?.code) throw new TransferError(409, "El comprador pidió el arrepentimiento: no se confirma el pago");
    if (current?.status === "por-confirmar" && !sameSubmission(current, reviewed)) throw new TransferError(409, STALE_REVIEW);
    throw new TransferError(409, "Otra persona ya revisó esta compra. Recargá la página");
  }

  sendQuietly(`el email de compra confirmada de ${updated.code}`, Promise.resolve().then(() => sendOrderPaidEmail(updated)));
  await Promise.all([
    auditTwice(`registrar la confirmación de ${updated.code}`, () => audit(actor, "pago.confirmado", updated, { before: "por-confirmar", after: "pagada", ip })),
    quietly(`poner el plazo de los comprobantes de ${updated.code}`, () => closeReceipts(updated._id)),
  ]);
  return updated;
};

// El comprobante no corresponde (otra cuenta, otro monto, ilegible): vuelve a pendiente con el motivo.
export const rejectTransfer = async ({ orderId, actor, reason, ip, submittedAt }) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new TransferError(404, "Compra no encontrada");
  const text = typeof reason === "string" ? reason.trim().replace(/\s+/g, " ") : "";
  if (text.length < REASON_MIN || text.length > REASON_MAX) {
    throw new TransferError(400, `Contale al comprador qué falta, entre ${REASON_MIN} y ${REASON_MAX} caracteres`, "reason");
  }
  const reviewed = readSubmission(submittedAt);
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: "por-confirmar", "payment.provider": "transferencia", "transfer.submittedAt": reviewed },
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
    const current = await Order.findOne({ _id: orderId, "payment.provider": "transferencia" }).select("status transfer.submittedAt").lean();
    if (!current) throw new TransferError(404, "Compra no encontrada");
    if (current.status === "por-confirmar") throw new TransferError(409, STALE_REVIEW);
    throw new TransferError(409, "Esta compra no tiene un comprobante esperando confirmación");
  }

  await Promise.all([
    auditTwice(`registrar el rechazo de ${updated.code}`, () => audit(actor, "pago.rechazado", updated, { before: "por-confirmar", after: `pendiente: ${text}`.slice(0, 200), ip })),
    quietly(`avisar el rechazo de ${updated.code}`, async () => {
      const buyer = await buyerOf(updated);
      if (!buyer) return;
      await mailer.send({
        to: buyer.email,
        name: `${buyer.first_name} ${buyer.last_name}`,
        ...transferRejectedEmail({ order: updated, user: buyer, base: appUrl() }),
      });
    }),
  ]);
  return updated;
};

// Cola del panel de ventas: comprobantes esperando revisión, los más viejos primero.
export const TRANSFER_QUEUE_LIMIT = 50;
export const transferQueue = async () => {
  const orders = await Order.find({ status: "por-confirmar" })
    .sort({ createdAt: 1 })
    .limit(TRANSFER_QUEUE_LIMIT)
    .populate("user", "first_name last_name email")
    .lean();
  // Las coincidencias se calculan ahora, no solo al recibir el comprobante.
  const duplicates = await Promise.all(orders.map(duplicatesOf));
  return orders.map((order, index) => ({ ...order, transfer: { ...order.transfer, duplicates: duplicates[index] } }));
};

// Coincidencias actuales de una compra, para quien la revisa.
export const currentDuplicates = duplicatesOf;

// Comprobantes de compras ya cerradas que quedaron sin plazo de borrado (porque falló ese paso
// al confirmar o al cancelar). Corre junto con el vencimiento de las compras.
export const closeForgottenReceipts = async () => {
  const open = await Receipt.distinct("order", { deleteAfter: null });
  if (!open.length) return 0;
  const closed = await Order.find({ _id: mongoose.trusted({ $in: open }), status: mongoose.trusted({ $in: ["pagada", "cancelada"] }) }).select("_id").lean();
  await Promise.all(closed.map((order) => closeReceipts(order._id)));
  return closed.length;
};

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
