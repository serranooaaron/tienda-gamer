import mongoose from "mongoose";

// Comprobante de una transferencia: el archivo va en la base y no en el disco, porque el disco
// de Render se borra en cada deploy. Solo lo ven quien compró, ventas y el administrador, por
// una ruta con sesión (nunca desde public/).
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const RECEIPT_RETENTION_DAYS = 90;

const receiptSchema = new mongoose.Schema({
  order: { type: mongoose.Schema.Types.ObjectId, ref: "Order", required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  contentType: { type: String, required: true, enum: RECEIPT_TYPES },
  size: { type: Number, required: true, min: 1 },
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  data: { type: Buffer, required: true },
  // Se completa cuando la compra se paga o se cancela: el archivo se borra solo 90 días después
  // (índice TTL). La compra conserva el número de operación y quién confirmó el pago.
  deleteAfter: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

receiptSchema.index({ order: 1 });
// El mismo archivo en otra compra: posible comprobante reutilizado.
receiptSchema.index({ sha256: 1 });
receiptSchema.index({ deleteAfter: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("Receipt", receiptSchema);
