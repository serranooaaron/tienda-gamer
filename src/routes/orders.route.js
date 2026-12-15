import express from "express";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import { requireAuth, requireStaff, requireVerifiedEmail } from "../middlewares/auth.middleware.js";
import { isStaff } from "../utils/roles.js";
import { ShippingError, advanceShipping } from "../services/shipping.service.js";
import { CheckoutError, createOrderFromCart } from "../services/orders.service.js";
import { startPayment } from "../services/payments.service.js";
import { PaymentError } from "../services/mercadoPago.js";
import { WithdrawalError, requestWithdrawal } from "../services/withdrawal.service.js";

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
