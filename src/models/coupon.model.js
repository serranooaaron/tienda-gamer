import mongoose from "mongoose";

export const COUPON_KINDS = ["porcentaje", "monto"];

// Cupón de descuento que crea el administrador. Descuenta un porcentaje o un monto fijo de los
// productos (no del envío), una vez por persona, con compra mínima, vigencia y usos opcionales.
const couponSchema = new mongoose.Schema({
  // Lo que escribe el comprador: letras, números y guiones, en mayúsculas.
  code: { type: String, required: true, trim: true, uppercase: true, minLength: 4, maxLength: 20, match: /^[A-Z0-9-]+$/ },
  kind: { type: String, enum: COUPON_KINDS, required: true },
  // Porcentaje (1 a 90) o pesos.
  value: { type: Number, required: true, min: 1 },
  // Total de productos mínimo para usarlo (0: sin mínimo).
  minSubtotal: { type: Number, default: 0, min: 0 },
  // Vigencia: sin fecha de fin, vale hasta que se desactive.
  startsAt: { type: Date, default: null },
  endsAt: { type: Date, default: null },
  // Usos en total (null: sin tope). uses cuenta las compras que lo tienen y no se cancelaron.
  maxUses: { type: Number, default: null, min: 1 },
  uses: { type: Number, default: 0, min: 0 },
  active: { type: Boolean, default: true },
  createdByEmail: { type: String, required: true },
}, { timestamps: true });

couponSchema.index({ code: 1 }, { unique: true });
// Panel: los más nuevos primero.
couponSchema.index({ createdAt: -1 });

const Coupon = mongoose.model("Coupon", couponSchema);

export default Coupon;
