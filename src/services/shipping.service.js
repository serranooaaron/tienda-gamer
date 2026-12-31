// Avance del envío desde el panel: despachar (con número de seguimiento), avisar que está listo
// para retirar y marcar entregado. Cada paso es una transición condicional sobre el estado
// actual: un doble clic o dos administradores a la vez no lo aplican dos veces.
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import { methodById } from "../utils/shipping.js";
import { sendReviewInviteEmail, sendShippingEmail } from "../utils/orderEmails.js";

export class ShippingError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Desde qué estado se llega a cada uno, y para qué formas de entrega.
const STEPS = {
  despachado: { from: "preparando", kinds: ["domicilio", "sucursal"] },
  "listo-para-retirar": { from: "preparando", kinds: ["retiro"] },
  entregado: { from: mongoose.trusted({ $in: ["despachado", "listo-para-retirar"] }), kinds: ["domicilio", "sucursal", "retiro"] },
};
// Números de seguimiento de Correo Argentino y Andreani: letras, números y guiones.
const TRACKING = /^[A-Z0-9-]{6,40}$/;

export const advanceShipping = async ({ orderId, status, trackingNumber }) => {
  const step = typeof status === "string" && Object.hasOwn(STEPS, status) ? STEPS[status] : null;
  if (!step) throw new ShippingError(400, "Ese estado de envío no existe");
  const order = mongoose.Types.ObjectId.isValid(orderId) ? await Order.findById(orderId).lean() : null;
  if (!order) throw new ShippingError(404, "Compra no encontrada");
  if (!order.shipping) throw new ShippingError(409, "Esta compra es anterior a los envíos: se coordina por fuera de la tienda");
  if (order.status !== "pagada") throw new ShippingError(409, "Solo se despachan compras pagadas");
  if (order.withdrawal?.code) throw new ShippingError(409, "El comprador pidió el arrepentimiento: no se despacha");

  const method = methodById(order.shipping.method);
  if (!step.kinds.includes(method.kind)) {
    throw new ShippingError(409, method.kind === "retiro" ? "Un retiro en el local no se despacha: marcalo listo para retirar" : "Este envío se despacha con su número de seguimiento");
  }

  const set = { "shipping.status": status };
  if (status === "despachado") {
    const number = typeof trackingNumber === "string" ? trackingNumber.trim().toUpperCase() : "";
    if (!TRACKING.test(number)) throw new ShippingError(400, "Escribí el número de seguimiento del transportista (de 6 a 40 letras o números)");
    set["shipping.trackingNumber"] = number;
  }

  const updated = await Order.findOneAndUpdate(
    { _id: order._id, status: "pagada", "shipping.status": step.from, "withdrawal.code": null },
    { $set: set, $push: { "shipping.events": { status, at: new Date() } } },
    { returnDocument: "after" },
  ).lean();
  if (!updated) throw new ShippingError(409, "El envío ya cambió de estado. Recargá la página");

  // El aviso sale una vez, con la transición. Si el email falla, el estado queda igual.
  // Al entregarse no hay nada que avisar del envío: el email invita a opinar.
  const notify = status === "entregado" ? sendReviewInviteEmail : sendShippingEmail;
  notify(updated).catch((error) => console.error(`No se pudo enviar el email de "${status}" de ${updated.code}: ${error.message}`));
  return updated;
};
