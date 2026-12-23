// Cupones de descuento.
//
// - El administrador los crea en /admin/cupones: porcentaje (1 a 90 %) o monto fijo, con compra
//   mínima, vigencia y tope de usos opcionales. No se editan: se desactivan y se crea otro.
// - El comprador lo escribe en el checkout. checkCoupon solo muestra el descuento; el que vale
//   es el que calcula redeemCoupon al crear la orden, con los precios de la base.
// - Descuenta de los productos, no del envío. El envío gratis se mide con los productos antes
//   del cupón, así lo que se ve al elegir la entrega no cambia al aplicarlo.
// - Cada persona lo usa una vez (índice único en CouponRedemption). Si la compra se cancela
//   (vence, se rechaza el pago, arrepentimiento), el uso se devuelve.
import mongoose from "mongoose";
import AuditLog from "../models/auditLog.model.js";
import Coupon, { COUPON_KINDS } from "../models/coupon.model.js";
import CouponRedemption from "../models/couponRedemption.model.js";

export const PERCENT_MAX = 90;
export const AMOUNT_MAX = 10_000_000;
export const USES_MAX = 100_000;
export const PANEL_LIMIT = 100;
const CODE_FORMAT = /^[A-Z0-9-]{4,20}$/;
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}$/;

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

export class CouponError extends Error {
  constructor(status, message, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export const normalizeCode = (value) => (typeof value === "string" ? value.trim().toUpperCase().replace(/\s+/g, "") : "");

// Cuánto descuenta sobre un total de productos, en pesos enteros.
export const discountFor = (coupon, subtotal) => (coupon.kind === "porcentaje"
  ? Math.round((subtotal * coupon.value) / 100)
  : Math.min(coupon.value, subtotal));

export const couponLabel = (coupon) => (coupon.kind === "porcentaje"
  ? `${coupon.value} % de descuento`
  : `${money.format(coupon.value)} de descuento`);

// ----- Comprador

// El cupón que se puede usar en una compra de subtotal pesos, o el motivo por el que no.
const findUsableCoupon = async ({ code, userId, subtotal, now = new Date() }) => {
  const text = normalizeCode(code);
  if (!CODE_FORMAT.test(text)) throw new CouponError(400, "Ese cupón no existe", "coupon");
  const coupon = await Coupon.findOne({ code: text }).lean();
  if (!coupon || !coupon.active) throw new CouponError(400, "Ese cupón no existe o ya no está activo", "coupon");
  if (coupon.startsAt && coupon.startsAt > now) throw new CouponError(400, "Ese cupón todavía no está vigente", "coupon");
  if (coupon.endsAt && coupon.endsAt < now) throw new CouponError(400, "Ese cupón venció", "coupon");
  if (coupon.maxUses && coupon.uses >= coupon.maxUses) throw new CouponError(400, "Ese cupón ya se agotó", "coupon");
  if (await CouponRedemption.exists({ coupon: coupon._id, user: userId })) {
    throw new CouponError(400, "Ya usaste este cupón en otra compra", "coupon");
  }
  if (subtotal < coupon.minSubtotal) {
    throw new CouponError(400, `Este cupón es para compras desde ${money.format(coupon.minSubtotal)} en productos`, "coupon");
  }
  return { coupon, amount: discountFor(coupon, subtotal) };
};

// Para el checkout: qué descontaría, sin reservar nada.
export const checkCoupon = async ({ code, userId, subtotal }) => {
  const { coupon, amount } = await findUsableCoupon({ code, userId, subtotal });
  return { code: coupon.code, label: couponLabel(coupon), amount, subtotal, minSubtotal: coupon.minSubtotal };
};

// Al crear la orden: reserva el uso. Primero el registro único por persona (dos compras a la
// vez con el mismo cupón: una sola lo consigue) y después el contador, condicionado al tope.
export const redeemCoupon = async ({ code, userId, subtotal, now = new Date() }) => {
  const { coupon, amount } = await findUsableCoupon({ code, userId, subtotal, now });
  let redemption;
  try {
    redemption = await CouponRedemption.create({ coupon: coupon._id, user: userId });
  } catch (error) {
    if (error?.code === 11000) throw new CouponError(409, "Ya usaste este cupón en otra compra", "coupon");
    throw error;
  }
  const claimed = await Coupon.updateOne(
    { _id: coupon._id, active: true, ...(coupon.maxUses ? { uses: mongoose.trusted({ $lt: coupon.maxUses }) } : {}) },
    { $inc: { uses: 1 } },
  );
  if (!claimed.modifiedCount) {
    await CouponRedemption.deleteOne({ _id: redemption._id });
    throw new CouponError(409, "Ese cupón se acaba de agotar", "coupon");
  }
  return {
    redemptionId: redemption._id,
    discount: { coupon: coupon._id, code: coupon.code, kind: coupon.kind, value: coupon.value, amount },
  };
};

export const attachRedemption = (redemptionId, orderId) => CouponRedemption.updateOne({ _id: redemptionId }, { $set: { order: orderId } });

// Devuelve un uso: el registro se borra una vez, así el contador baja una sola vez aunque
// dos procesos cancelen la misma compra.
const releaseWhere = async (filter, couponId) => {
  const { deletedCount } = await CouponRedemption.deleteOne(filter);
  if (deletedCount) await Coupon.updateOne({ _id: couponId, uses: mongoose.trusted({ $gt: 0 }) }, { $inc: { uses: -1 } });
};
export const releaseRedemption = (redemptionId, couponId) => releaseWhere({ _id: redemptionId }, couponId);
export const releaseCouponOf = (order) => (order?.discount ? releaseWhere({ order: order._id }, order.discount.coupon) : null);

// ----- Administrador

// "2026-12-31" → fin (o comienzo) de ese día en Argentina.
const readDay = (value, field, endOfDay) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !DATE_FORMAT.test(value)) throw new CouponError(400, "Usá una fecha válida", field);
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}-03:00`);
  if (Number.isNaN(date.getTime())) throw new CouponError(400, "Usá una fecha válida", field);
  return date;
};

const readWhole = (value, field, { min, max, label }) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isInteger(number) || number < min || number > max) throw new CouponError(400, `${label} va de ${min} a ${max.toLocaleString("es-AR")}`, field);
  return number;
};

const readOptionalWhole = (value, field, options) => (value === undefined || value === null || value === "" ? null : readWhole(value, field, options));

// Lee el formulario del panel. Solo estos campos: el resto del cuerpo se ignora.
export const readCouponInput = (body = {}, now = new Date()) => {
  const code = normalizeCode(body.code);
  if (!CODE_FORMAT.test(code)) throw new CouponError(400, "El código tiene de 4 a 20 letras, números o guiones", "code");
  if (!COUPON_KINDS.includes(body.kind)) throw new CouponError(400, "Elegí si descuenta un porcentaje o un monto", "kind");
  const value = body.kind === "porcentaje"
    ? readWhole(body.value, "value", { min: 1, max: PERCENT_MAX, label: "El porcentaje" })
    : readWhole(body.value, "value", { min: 1, max: AMOUNT_MAX, label: "El monto" });
  const minSubtotal = readOptionalWhole(body.minSubtotal, "minSubtotal", { min: 0, max: AMOUNT_MAX, label: "La compra mínima" }) ?? 0;
  // Un monto fijo nunca puede dejar la compra en cero: Mercado Pago no cobra $ 0.
  if (body.kind === "monto" && minSubtotal <= value) throw new CouponError(400, "Con un monto fijo, la compra mínima tiene que ser mayor que el descuento", "minSubtotal");
  const startsAt = readDay(body.startsAt, "startsAt", false);
  const endsAt = readDay(body.endsAt, "endsAt", true);
  if (endsAt && endsAt < now) throw new CouponError(400, "La fecha de fin ya pasó", "endsAt");
  if (startsAt && endsAt && endsAt < startsAt) throw new CouponError(400, "La fecha de fin es anterior a la de inicio", "endsAt");
  const maxUses = readOptionalWhole(body.maxUses, "maxUses", { min: 1, max: USES_MAX, label: "El tope de usos" });
  return { code, kind: body.kind, value, minSubtotal, startsAt, endsAt, maxUses };
};

const audit = (actor, action, coupon, { before = null, after = null, ip = null } = {}) => AuditLog.create({
  action,
  actor: actor.id,
  actorEmail: actor.email,
  target: { kind: "cupon", id: coupon._id, label: coupon.code },
  before,
  after,
  ip: ip ? String(ip).slice(0, 64) : null,
});

export const createCoupon = async ({ actor, body, ip }) => {
  const input = readCouponInput(body);
  let coupon;
  try {
    coupon = await Coupon.create({ ...input, createdByEmail: actor.email });
  } catch (error) {
    if (error?.code === 11000) throw new CouponError(409, "Ya hay un cupón con ese código", "code");
    throw error;
  }
  await audit(actor, "cupon.creado", coupon, { after: `${coupon.code}: ${couponLabel(coupon)}`.slice(0, 200), ip })
    .catch((error) => console.error(`No se pudo registrar el cupón ${coupon.code}: ${error.message}`));
  return coupon.toObject();
};

export const setCouponActive = async ({ actor, couponId, active, ip }) => {
  if (!mongoose.Types.ObjectId.isValid(couponId)) throw new CouponError(404, "Cupón no encontrado");
  if (typeof active !== "boolean") throw new CouponError(400, "Indicá si el cupón queda activo (true o false)");
  const coupon = await Coupon.findOneAndUpdate({ _id: couponId }, { $set: { active } }, { returnDocument: "before" }).lean();
  if (!coupon) throw new CouponError(404, "Cupón no encontrado");
  if (coupon.active !== active) {
    await audit(actor, "cupon.activado", coupon, { before: coupon.active ? "activo" : "desactivado", after: active ? "activo" : "desactivado", ip })
      .catch((error) => console.error(`No se pudo registrar el cambio del cupón ${coupon.code}: ${error.message}`));
  }
  return { ...coupon, active };
};

// Estado para el panel, en orden de importancia.
export const couponState = (coupon, now = new Date()) => {
  if (!coupon.active) return { label: "Desactivado", badge: "" };
  if (coupon.endsAt && coupon.endsAt < now) return { label: "Vencido", badge: "badge--out" };
  if (coupon.maxUses && coupon.uses >= coupon.maxUses) return { label: "Agotado", badge: "badge--out" };
  if (coupon.startsAt && coupon.startsAt > now) return { label: "Programado", badge: "badge--warn" };
  return { label: "Activo", badge: "badge--ok" };
};

export const couponsPanel = async (now = new Date()) => {
  const coupons = await Coupon.find().sort({ createdAt: -1 }).limit(PANEL_LIMIT).lean();
  return coupons.map((coupon) => ({ ...coupon, label: couponLabel(coupon), state: couponState(coupon, now) }));
};
