import mongoose from "mongoose";

// Un cupón usado por una persona en una compra. El índice único es lo que hace que cada persona
// lo use una sola vez, aunque mande dos compras a la vez. Si la compra se cancela, el registro
// se borra y el cupón se puede volver a usar.
const couponRedemptionSchema = new mongoose.Schema({
  coupon: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

couponRedemptionSchema.index({ coupon: 1, user: 1 }, { unique: true });
couponRedemptionSchema.index({ order: 1 });

const CouponRedemption = mongoose.model("CouponRedemption", couponRedemptionSchema);

export default CouponRedemption;
