import express from "express";
import Cart from "../models/cart.model.js";
import { requireAdmin, requireAuth } from "../middlewares/auth.middleware.js";
import { CouponError, checkCoupon, couponsPanel, createCoupon, setCouponActive } from "../services/coupons.service.js";
import { serverError } from "../utils/errorResponses.js";

const couponsRouter = express.Router();

const fail = (res, error, fallback) => {
  if (error instanceof CouponError) {
    return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
  }
  return serverError(res, error, fallback);
};

// Checkout: cuánto descuenta el cupón sobre el carrito guardado. No reserva nada: el descuento
// que vale es el que se calcula al crear la orden.
couponsRouter.post("/check", requireAuth, async (req, res) => {
  try {
    const cart = req.user.cart ? await Cart.findById(req.user.cart).populate("products.product", "price status").lean() : null;
    const subtotal = (cart?.products ?? [])
      .filter((item) => item.product?.status)
      .reduce((sum, item) => sum + item.product.price * item.quantity, 0);
    if (!subtotal) throw new CouponError(400, "Tu carrito está vacío", "coupon");
    const payload = await checkCoupon({ code: req.body?.code, userId: req.user.id, subtotal });
    return res.json({ status: "success", message: `Cupón ${payload.code}: ${payload.label}`, payload });
  } catch (error) {
    return fail(res, error, "No pudimos revisar el cupón. Probá de nuevo");
  }
});

// Panel del administrador general.
couponsRouter.get("/", requireAdmin, async (_req, res) => {
  try {
    return res.json({ status: "success", payload: await couponsPanel() });
  } catch (error) {
    return fail(res, error, "No pudimos leer los cupones");
  }
});

couponsRouter.post("/", requireAdmin, async (req, res) => {
  try {
    const coupon = await createCoupon({ actor: req.user, body: req.body, ip: req.ip });
    return res.status(201).json({ status: "success", message: `Cupón ${coupon.code} creado`, payload: coupon });
  } catch (error) {
    return fail(res, error, "No pudimos crear el cupón. Probá de nuevo");
  }
});

// Activar o desactivar: { active: true } o { active: false }.
couponsRouter.patch("/:id", requireAdmin, async (req, res) => {
  try {
    const coupon = await setCouponActive({ actor: req.user, couponId: req.params.id, active: req.body?.active, ip: req.ip });
    return res.json({ status: "success", message: coupon.active ? `Cupón ${coupon.code} activado` : `Cupón ${coupon.code} desactivado`, payload: { active: coupon.active } });
  } catch (error) {
    return fail(res, error, "No pudimos cambiar el cupón. Probá de nuevo");
  }
});

export default couponsRouter;
