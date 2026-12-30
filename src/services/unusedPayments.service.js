// Pagos de Mercado Pago que se aprobaron pero no pagan ninguna compra, y hay que devolver:
// - "compra-cancelada": la compra ya estaba cancelada (venció, por ejemplo). No se revive,
//   porque el stock pudo venderse a otra persona.
// - "pago-duplicado": la compra ya estaba pagada con otro pago.
//
// Quedan guardados en la compra, aparecen en el panel de ventas y salen dos avisos por email:
// a quien compró y a la tienda. El reintegro se hace desde la cuenta de Mercado Pago; cuando
// Mercado Pago avisa que se devolvió, el pago sale solo de la lista.
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import User from "../models/user.model.js";
import { appUrl, mailer } from "../utils/mailer.js";
import { STAFF_ROLES } from "../utils/roles.js";
import { unusedPaymentBuyerEmail, unusedPaymentStaffEmail } from "../utils/unusedPaymentEmails.js";

export const REFUND_QUEUE_LIMIT = 50;

const PERSON = "first_name last_name email";

// Un email que falla no frena al otro: el pago ya está en el panel.
const notify = async (order, unused) => {
  const [buyer, staff] = await Promise.all([
    User.findById(order.user).select(PERSON).lean(),
    User.find({ role: mongoose.trusted({ $in: STAFF_ROLES }) }).select(PERSON).lean(),
  ]);
  const base = appUrl();
  const send = (person, email) => mailer.send({ to: person.email, name: `${person.first_name} ${person.last_name}`, ...email })
    .catch((error) => console.error(`No se pudo avisar el pago para reintegrar ${unused.id} (${order.code}): ${error.message}`));
  await Promise.all([
    ...(buyer ? [send(buyer, unusedPaymentBuyerEmail({ order, unused, user: buyer, base }))] : []),
    ...staff.map((person) => send(person, unusedPaymentStaffEmail({ order, unused, user: person, base }))),
  ]);
};

// Registra un pago aprobado que la compra no puede usar. La condición sobre el id va en la misma
// operación que el alta: un aviso repetido no lo registra ni lo avisa dos veces.
export const recordUnusedPayment = async (order, payment) => {
  const unused = {
    id: String(payment.id),
    amount: Number(payment.transaction_amount),
    method: payment.payment_method_id ?? null,
    reason: order.status === "cancelada" ? "compra-cancelada" : "pago-duplicado",
    status: "por-reintegrar",
    receivedAt: new Date(),
  };
  const { modifiedCount } = await Order.updateOne(
    { _id: order._id, "unusedPayments.id": mongoose.trusted({ $ne: unused.id }) },
    { $push: { unusedPayments: unused } },
  );
  if (!modifiedCount) return false;
  notify(order, unused).catch((error) => console.error(`No se pudo avisar el pago para reintegrar ${unused.id} (${order.code}): ${error.message}`));
  return true;
};

// Mercado Pago devolvió el pago: sale de la lista. Devuelve true si era uno de estos.
export const settleUnusedPayment = async (orderId, paymentId) => {
  const id = String(paymentId);
  const { matchedCount } = await Order.updateOne(
    { _id: orderId, "unusedPayments.id": id },
    { $set: { "unusedPayments.$[item].status": "reintegrado", "unusedPayments.$[item].refundedAt": new Date() } },
    { arrayFilters: [{ "item.id": id, "item.status": "por-reintegrar" }] },
  );
  return matchedCount === 1;
};

// Panel de ventas: los pagos que faltan devolver, los más viejos primero.
export const refundQueue = async () => {
  const orders = await Order.find({ "unusedPayments.status": "por-reintegrar" })
    .select("code user unusedPayments")
    .sort({ createdAt: 1 })
    .limit(REFUND_QUEUE_LIMIT)
    .populate("user", PERSON)
    .lean();
  return orders
    .flatMap((order) => order.unusedPayments
      .filter((unused) => unused.status === "por-reintegrar")
      .map((unused) => ({
        ...unused,
        orderId: order._id,
        code: order.code,
        customer: order.user ? `${order.user.first_name} ${order.user.last_name}` : "Cuenta borrada",
        duplicated: unused.reason === "pago-duplicado",
      })))
    .sort((a, b) => a.receivedAt - b.receivedAt);
};
