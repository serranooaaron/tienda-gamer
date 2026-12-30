// Pago de una orden con Mercado Pago Checkout Pro.
// 1. startPayment: arma la preferencia con los productos y precios de la orden guardada
//    (nunca con datos del navegador) y devuelve la dirección de pago de Mercado Pago.
// 2. confirmPayment (vuelta del comprador) y handleNotification (webhook): con el id del pago,
//    consultan el pago real a la API y aplican el mismo cambio de estado. Lo que digan la URL
//    de vuelta o el cuerpo del aviso no se usa.
// 3. expireStaleOrders: las órdenes que nadie pagó vencen y devuelven el stock.
import mongoose from "mongoose";
import { getPaymentSettings } from "./settings.service.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { PaymentError, mercadoPago } from "./mercadoPago.js";
import { appUrl } from "../utils/mailer.js";
import { sendOrderPaidEmail, sendRefundEmail } from "../utils/orderEmails.js";
import { closeReceipts } from "./transfer.service.js";
import { releaseCouponOf } from "./coupons.service.js";
import { recordUnusedPayment, settleUnusedPayment } from "./unusedPayments.service.js";

const PAYABLE = "pendiente";
// Una orden reserva su stock por 2 horas. La preferencia de Mercado Pago vence al mismo tiempo,
// así nadie puede pagar una orden que ya se canceló.
export const ORDER_TTL_MINUTES = 120;
// Un pago "en proceso" (por ejemplo, efectivo en Rapipago) puede tardar: esas órdenes esperan
// hasta 3 días a que Mercado Pago avise el resultado.
const IN_PROCESS_TTL_MINUTES = 3 * 24 * 60;
const IN_PROCESS = ["pending", "in_process", "authorized"];
// Estados de un pago que ya no vale. Solo deshacen la compra que ese mismo pago pagó: una compra
// puede tener varios intentos (un cupón de efectivo sin pagar y después una tarjeta), y el
// vencimiento de uno viejo no toca la compra pagada con otro.
const UNDO = ["cancelled", "refunded", "charged_back"];

const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60 * 1000);
const byTransfer = (order) => order.payment?.provider === "transferencia";
const isExpired = (order) => order.status === PAYABLE && (byTransfer(order)
  ? order.transfer?.deadline < new Date()
  : !IN_PROCESS.includes(order.payment?.status) && order.createdAt < minutesAgo(ORDER_TTL_MINUTES));

const findOwnOrder = async (orderId, userId) => {
  const order = mongoose.Types.ObjectId.isValid(orderId) ? await Order.findById(orderId).lean() : null;
  if (!order || order.user.toString() !== userId) throw new PaymentError(404, "Compra no encontrada");
  return order;
};

// Cancela una orden y devuelve su stock. La transición es condicional: si dos procesos
// cancelan a la vez (un aviso y el vencimiento), solo uno la encuentra y el stock vuelve una vez.
// match: condiciones extra sobre la orden; set: otros campos para guardar. Van en la misma operación.
export const cancelOrder = async (orderId, fromStatuses = [PAYABLE], reason = "vencida", match = {}, set = {}) => {
  const cancelled = await Order.findOneAndUpdate(
    { ...match, _id: orderId, status: mongoose.trusted({ $in: fromStatuses }) },
    { $set: { ...set, status: "cancelada", cancelReason: reason, cancelledAt: new Date() } },
    { returnDocument: "after" },
  ).lean();
  if (!cancelled) return null;
  await Promise.all([
    ...cancelled.items.map((item) => Product.updateOne({ _id: item.product }, { $inc: { stock: item.quantity } })),
    // Si tenía comprobantes de transferencia, se borran solos a los 90 días.
    closeReceipts(cancelled._id),
    // Si usó un cupón, la persona lo puede volver a usar.
    releaseCouponOf(cancelled),
  ]);
  return cancelled;
};

export const startPayment = async ({ orderId, userId, baseUrl }) => {
  const order = await findOwnOrder(orderId, userId);
  if (isExpired(order)) {
    await cancelOrder(order._id);
    throw new PaymentError(409, "La compra venció y los productos volvieron al stock. Puedes armar el carrito de nuevo");
  }
  if (order.status !== PAYABLE) throw new PaymentError(409, "Esta compra no está pendiente de pago");
  if (byTransfer(order)) throw new PaymentError(409, "Esta compra se paga por transferencia: mandá el comprobante desde la compra");

  // La dirección pública sale de APP_URL; sin ella (desarrollo) se usa la del pedido.
  const site = appUrl() && process.env.APP_URL ? appUrl() : baseUrl;
  const returnUrl = `${site}/orders/${order._id}/pago`;
  const secure = site.startsWith("https://");
  const expiresAt = new Date(new Date(order.createdAt).getTime() + ORDER_TTL_MINUTES * 60 * 1000);
  // Con cuotas sin interés activas, Mercado Pago no ofrece más cuotas que las anunciadas.
  const { installments } = await getPaymentSettings();
  const preference = await mercadoPago.createPreference({
    // El envío va como una línea más: así el monto que cobra Mercado Pago es el total de la orden.
    // Con cupón, los productos van en una sola línea ya descontada: Mercado Pago no acepta
    // líneas negativas y repartir el descuento entre productos podría no sumar exacto.
    items: [
      ...(order.discount
        ? [{
          id: "productos",
          title: `Compra ${order.code} (cupón ${order.discount.code})`,
          quantity: 1,
          unit_price: order.subtotal - order.discount.amount,
          currency_id: "ARS",
        }]
        : order.items.map((item) => ({
          id: item.product.toString(),
          title: item.title,
          quantity: item.quantity,
          unit_price: item.price,
          currency_id: "ARS",
        }))),
      ...(order.shipping?.cost > 0
        ? [{ id: "envio", title: `Envío: ${order.shipping.label}`, quantity: 1, unit_price: order.shipping.cost, currency_id: "ARS" }]
        : []),
    ],
    external_reference: order._id.toString(),
    statement_descriptor: "TIENDA GAMER",
    back_urls: { success: returnUrl, pending: returnUrl, failure: returnUrl },
    ...(installments.enabled ? { payment_methods: { installments: installments.max } } : {}),
    expires: true,
    expiration_date_from: new Date(order.createdAt).toISOString(),
    expiration_date_to: expiresAt.toISOString(),
    // Mercado Pago solo vuelve solo al sitio y solo avisa por webhook con https.
    ...(secure ? { auto_return: "approved", notification_url: `${site}/api/payments/webhook` } : {}),
  });

  await Order.updateOne({ _id: order._id }, { $set: { "payment.preferenceId": preference.id } });
  return { url: preference.init_point };
};

// Aplica a la orden lo que informa la API sobre un pago. Lo usan la vuelta y el webhook.
const applyPayment = async (order, payment) => {
  // El pago tiene que ser de esta orden y, si se aprobó, por el total de la orden.
  if (payment.external_reference !== order._id.toString()) throw new PaymentError(400, "Ese pago no corresponde a esta compra");
  if (payment.status === "approved" && Number(payment.transaction_amount) !== order.total) {
    console.error(`Pago ${payment.id} aprobado por ${payment.transaction_amount} para la orden ${order.code} de ${order.total}`);
    throw new PaymentError(409, "El monto del pago no coincide con la compra");
  }

  const paymentId = String(payment.id);
  const paymentInfo = {
    "payment.id": paymentId,
    "payment.status": payment.status,
    "payment.statusDetail": payment.status_detail ?? null,
    "payment.method": payment.payment_method_id ?? null,
    "payment.updatedAt": new Date(),
  };

  if (UNDO.includes(payment.status)) {
    // Un pago que la compra no usó y la tienda devolvió: sale de la lista de reintegros.
    if (await settleUnusedPayment(order._id, paymentId)) return;
    const reason = `pago ${payment.status}`;
    // Cancelado o reintegrado el pago que pagó la compra: se cancela y el stock vuelve una vez.
    // Un reintegro con la compra todavía pendiente (el aviso de aprobado no llegó) también la cancela.
    const cancelled = payment.status === "cancelled"
      ? await cancelOrder(order._id, ["pagada"], reason, { "payment.id": paymentId })
      : await cancelOrder(order._id, [PAYABLE, "pagada"], reason, { $or: [{ status: PAYABLE }, { "payment.id": paymentId }] });
    if (cancelled) {
      // Con el arrepentimiento pedido, este reintegro es la devolución que faltaba.
      const refund = payment.status === "refunded" && cancelled.withdrawal?.code
        ? { at: new Date(), credited: true, amount: Number(payment.transaction_amount) || order.total, reference: paymentId, byEmail: null }
        : null;
      const updated = await Order.findOneAndUpdate(
        { _id: order._id },
        { $set: { ...paymentInfo, ...(refund ? { "withdrawal.refund": refund } : {}) } },
        { returnDocument: "after" },
      ).lean();
      if (refund) {
        sendRefundEmail(updated).catch((error) => console.error(`No se pudo avisar la devolución de ${order.code}: ${error.message}`));
      }
      return;
    }
    // Un intento cancelado de una compra pendiente sigue abajo, como un rechazo: queda anotado y
    // se puede pagar con otro medio hasta que venza la reserva.
  }
  // Un pago de Mercado Pago no puede aprobar una compra que eligió transferencia.
  if (byTransfer(order)) throw new PaymentError(409, "Esta compra se paga por transferencia");
  // Transición condicional: si la orden ya no está pendiente (otro aviso llegó antes),
  // no se toca. Un aviso repetido o tardío no cambia nada dos veces.
  const approved = payment.status === "approved";
  // Un intento fallido no tapa a otro que sigue en proceso: la compra tiene que esperar a ese.
  const failed = !approved && !IN_PROCESS.includes(payment.status);
  const keepOther = failed
    ? { $or: [{ "payment.id": mongoose.trusted({ $in: [null, paymentId] }) }, { "payment.status": mongoose.trusted({ $nin: IN_PROCESS }) }] }
    : {};
  const nextStatus = approved ? { status: "pagada" } : {};
  // Con el pago aprobado, el envío pasa a "preparando" en la misma operación.
  const startShipping = approved && order.shipping
    ? { set: { "shipping.status": "preparando" }, push: { $push: { "shipping.events": { status: "preparando", at: new Date() } } } }
    : { set: {}, push: {} };
  const result = await Order.updateOne(
    { ...keepOther, _id: order._id, status: PAYABLE },
    { $set: { ...paymentInfo, ...nextStatus, ...startShipping.set }, ...startShipping.push },
  );
  if (approved && !result.modifiedCount) {
    // Aprobado, pero la compra no lo tomó. Si no es el mismo pago que ya la pagó, la plata entró
    // sin una compra que la use: queda para reintegrar.
    const current = await Order.findById(order._id).select("code user status payment.id").lean();
    const alreadyApplied = current?.status === "pagada" && current.payment?.id === paymentId;
    if (current && !alreadyApplied) await recordUnusedPayment(current, payment);
    return;
  }
  // El email sale solo con la transición a "pagada", que pasa una vez: un aviso repetido o la
  // vuelta del comprador después del webhook no la repiten. Si el email falla, la compra
  // queda pagada igual y el error queda en el log.
  if (nextStatus.status && result.modifiedCount === 1) {
    Order.findById(order._id).lean()
      .then((paid) => sendOrderPaidEmail(paid))
      .catch((error) => console.error(`No se pudo enviar el email de la compra ${order.code}: ${error.message}`));
  }
};

// Vuelta del comprador desde Mercado Pago: solo el dueño de la orden.
export const confirmPayment = async ({ orderId, userId, paymentId }) => {
  const order = await findOwnOrder(orderId, userId);
  if (/^\d{1,20}$/.test(String(paymentId ?? ""))) await applyPayment(order, await mercadoPago.getPayment(paymentId));
  return Order.findById(order._id).lean();
};

// Aviso de Mercado Pago (webhook), ya con la firma verificada. Solo importan los pagos:
// el aviso dice qué pago cambió y el estado real se consulta a la API.
export const handleNotification = async ({ type, paymentId }) => {
  if (type !== "payment" || !/^\d{1,20}$/.test(String(paymentId ?? ""))) return "ignorado";
  const payment = await mercadoPago.getPayment(paymentId);
  const orderId = payment.external_reference;
  const order = mongoose.Types.ObjectId.isValid(orderId) ? await Order.findById(orderId).lean() : null;
  if (!order) {
    console.error(`Aviso del pago ${payment.id} sin una orden de la tienda (${orderId ?? "sin referencia"})`);
    return "sin orden";
  }
  await applyPayment(order, payment);
  return "aplicado";
};

// Cancela las órdenes pendientes que vencieron y devuelve su stock. Corre al iniciar el
// servidor y cada 10 minutos (mientras el servicio está despierto).
// Mercado Pago: 2 horas (3 días si el pago está en proceso). Transferencia: su propio plazo
// (48 horas, o 24 después de un comprobante rechazado). Las que esperan confirmación
// ("por-confirmar") no vencen: la tienda tiene que revisarlas.
export const expireStaleOrders = async () => {
  const notTransfer = { "payment.provider": mongoose.trusted({ $ne: "transferencia" }) };
  const stale = await Order.find({
    status: PAYABLE,
    $or: [
      { ...notTransfer, "payment.status": mongoose.trusted({ $nin: IN_PROCESS }), createdAt: mongoose.trusted({ $lt: minutesAgo(ORDER_TTL_MINUTES) }) },
      { ...notTransfer, createdAt: mongoose.trusted({ $lt: minutesAgo(IN_PROCESS_TTL_MINUTES) }) },
      { "payment.provider": "transferencia", "transfer.deadline": mongoose.trusted({ $lt: new Date() }) },
    ],
  }, { _id: 1 }).lean();
  const results = await Promise.all(stale.map((order) => cancelOrder(order._id)));
  return results.filter(Boolean).length;
};
