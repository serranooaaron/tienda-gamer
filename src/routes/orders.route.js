import express from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import { requireAuth, requireStaff, requireVerifiedEmail } from "../middlewares/auth.middleware.js";
import { isStaff } from "../utils/roles.js";
import { ShippingError, advanceShipping } from "../services/shipping.service.js";
import { CheckoutError, createOrderFromCart } from "../services/orders.service.js";
import { startPayment } from "../services/payments.service.js";
import { PaymentError } from "../services/mercadoPago.js";
import { WithdrawalError, registerRefund, requestWithdrawal } from "../services/withdrawal.service.js";
import { TransferError, confirmTransfer, findSubmittableOrder, rejectTransfer, submitTransfer } from "../services/transfer.service.js";
import { limitReceiptUploads, receiveReceipts } from "../utils/receiptUpload.js";

const transferFailure = (res, error, fallback) => {
  if (error instanceof TransferError) {
    return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
  }
  console.error(fallback, error);
  return res.status(500).json({ status: "error", message: fallback });
};

// Tope de órdenes por consulta: el listado no crece sin límite.
export const ORDERS_LIMIT = 50;

const ordersRouter = express.Router();

ordersRouter.use(requireAuth);

// Compra el carrito del usuario logueado. Del body solo se lee la forma de entrega y los datos
// de quien recibe (validados campo por campo); el carrito sale de la sesión y los precios y el
// costo del envío, de la base.
ordersRouter.post("/", requireVerifiedEmail, async (req, res) => {
  try {
    const order = await createOrderFromCart({ userId: req.user.id, cartId: req.user.cart, body: req.body });
    return res.status(201).json({ status: "success", payload: order });
  } catch (error) {
    if (error instanceof CheckoutError) {
      return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
    }
    return res.status(500).json({ status: "error", message: "No se pudo completar la compra" });
  }
});

// Inicia el pago de una orden propia pendiente: devuelve la dirección de Checkout Pro.
// Detrás del proxy de Render, req.protocol es https gracias a TRUST_PROXY.
ordersRouter.post("/:oid/pay", requireVerifiedEmail, async (req, res) => {
  try {
    const baseUrl = `${req.protocol}://${req.get("host")}`;
    const payload = await startPayment({ orderId: req.params.oid, userId: req.user.id, baseUrl });
    return res.status(201).json({ status: "success", payload });
  } catch (error) {
    if (error instanceof PaymentError) return res.status(error.status).json({ status: "error", message: error.message });
    return res.status(500).json({ status: "error", message: "No se pudo iniciar el pago" });
  }
});

ordersRouter.get("/", async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(ORDERS_LIMIT).lean();
    return res.status(200).json({ status: "success", payload: orders });
  } catch (error) {
    return res.status(500).json({ status: "error", message: "Error al traer las compras" });
  }
});

// Botón de arrepentimiento: revoca una compra propia. No hace falta el email confirmado: es un
// derecho del comprador y no puede quedar detrás de un paso extra.
ordersRouter.post("/:oid/arrepentimiento", async (req, res) => {
  try {
    const result = await requestWithdrawal({ orderId: req.params.oid, userId: req.user.id, reason: req.body?.reason });
    return res.status(201).json({ status: "success", payload: result });
  } catch (error) {
    if (error instanceof WithdrawalError) {
      return res.status(error.status).json({ status: "error", message: error.message, ...(error.code ? { code: error.code } : {}) });
    }
    return res.status(500).json({ status: "error", message: "No pudimos registrar el pedido. Probá de nuevo en unos minutos." });
  }
});

// Ventas o el administrador: { credited, operationNumber }. Registra la transferencia de vuelta o,
// con credited: false, que la del comprador nunca se acreditó.
ordersRouter.post("/:oid/arrepentimiento/devolucion", requireStaff, async (req, res) => {
  try {
    const { credited, operationNumber } = req.body ?? {};
    const order = await registerRefund({ orderId: req.params.oid, actor: req.user, credited, operationNumber, ip: req.ip });
    const message = credited ? `Devolución de ${order.code} registrada: le avisamos al comprador` : `Trámite de ${order.code} cerrado: le avisamos al comprador`;
    return res.json({ status: "success", message, payload: { status: order.status } });
  } catch (error) {
    if (error instanceof WithdrawalError) {
      return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
    }
    console.error("No pudimos registrar la devolución", error);
    return res.status(500).json({ status: "error", message: "No pudimos registrar la devolución. Probá de nuevo en unos minutos." });
  }
});

// Avance del envío, ventas y despacho o el administrador: { status, trackingNumber }.
ordersRouter.patch("/:oid/shipping", requireStaff, async (req, res) => {
  try {
    const order = await advanceShipping({ orderId: req.params.oid, status: req.body?.status, trackingNumber: req.body?.trackingNumber });
    return res.status(200).json({ status: "success", payload: { shipping: order.shipping } });
  } catch (error) {
    if (error instanceof ShippingError) return res.status(error.status).json({ status: "error", message: error.message });
    return res.status(500).json({ status: "error", message: "No pudimos actualizar el envío" });
  }
});

// Transferencia: el comprador manda el comprobante (campo "receipts", hasta 3 archivos) y/o el
// número de operación (campo "operationNumber"), en un formulario multipart.
// Antes de leer los archivos se comprueba que la compra sea suya y espere el comprobante, y que no
// tenga otra carga en curso: los archivos se reciben en memoria.
const checkTransferOrder = async (req, res, next) => {
  try {
    await findSubmittableOrder({ orderId: req.params.oid, userId: req.user.id });
    return next();
  } catch (error) {
    return transferFailure(res, error, "No pudimos guardar el comprobante. Probá de nuevo");
  }
};

ordersRouter.post("/:oid/transfer", requireVerifiedEmail, checkTransferOrder, limitReceiptUploads, receiveReceipts, async (req, res) => {
  try {
    const order = await submitTransfer({ orderId: req.params.oid, userId: req.user.id, files: req.receipts, operationNumber: req.body?.operationNumber });
    return res.status(201).json({ status: "success", message: "Recibimos tu comprobante: te avisamos cuando confirmemos el pago", payload: { status: order.status } });
  } catch (error) {
    return transferFailure(res, error, "No pudimos guardar el comprobante. Probá de nuevo");
  }
});

// Ventas o el administrador: la plata está en la cuenta.
ordersRouter.post("/:oid/transfer/confirm", requireStaff, async (req, res) => {
  try {
    const order = await confirmTransfer({ orderId: req.params.oid, actor: req.user, ip: req.ip, submittedAt: req.body?.submittedAt });
    return res.json({ status: "success", message: `Pago de ${order.code} confirmado: ya podés prepararla`, payload: { status: order.status } });
  } catch (error) {
    return transferFailure(res, error, "No pudimos confirmar el pago");
  }
});

// Ventas o el administrador: el comprobante no alcanza. { reason } le llega al comprador.
ordersRouter.post("/:oid/transfer/reject", requireStaff, async (req, res) => {
  try {
    const order = await rejectTransfer({ orderId: req.params.oid, actor: req.user, reason: req.body?.reason, ip: req.ip, submittedAt: req.body?.submittedAt });
    return res.json({ status: "success", message: `Le avisamos al comprador de ${order.code} qué falta`, payload: { status: order.status } });
  } catch (error) {
    return transferFailure(res, error, "No pudimos rechazar el comprobante");
  }
});

// Una orden ajena responde igual que una inexistente: no revela que el id existe.
ordersRouter.get("/:oid", async (req, res) => {
  try {
    const { oid } = req.params;
    const order = mongoose.Types.ObjectId.isValid(oid) ? await Order.findById(oid).lean() : null;
    const canSee = order && (isStaff(req.user.role) || order.user.toString() === req.user.id);
    if (!canSee) return res.status(404).json({ status: "error", message: "Compra no encontrada" });
    return res.status(200).json({ status: "success", payload: order });
  } catch (error) {
    return res.status(500).json({ status: "error", message: "Error al traer la compra" });
  }
});

export default ordersRouter;
