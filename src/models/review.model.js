import mongoose from "mongoose";

export const COMMENT_MAX = 1000;

// La opinión de alguien que compró un producto. Quién puede escribirla lo decide
// services/reviews.service.js mirando sus compras.
const reviewSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  rating: { type: Number, required: true, min: 1, max: 5, validate: Number.isInteger },
  comment: { type: String, default: "", maxLength: COMMENT_MAX },
  // La ocultó el administrador: no se muestra ni cuenta en el promedio, pero no se borra.
  hidden: { type: Boolean, default: false },
}, { timestamps: true });

// Una reseña por persona y producto.
reviewSchema.index({ product: 1, user: 1 }, { unique: true });
// Las de un producto, de la más nueva a la más vieja. También sirve para el promedio.
reviewSchema.index({ product: 1, hidden: 1, createdAt: -1 });

export default mongoose.model("Review", reviewSchema);
