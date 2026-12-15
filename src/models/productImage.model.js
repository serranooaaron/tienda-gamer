import mongoose from "mongoose";

// Fotos de productos que sube el administrador. Van en la base y no en el disco porque el disco
// de Render se borra en cada deploy o reinicio. El panel las achica antes de subirlas (1200 px
// y WebP), así cada una pesa del orden de 100 KB. Las fotos de fábrica siguen en el repo
// (public/image/productos): son parte del código y del catálogo de ejemplo.
export const PRODUCT_IMAGE_TYPES = ["image/webp", "image/jpeg", "image/png"];

const productImageSchema = new mongoose.Schema({
  contentType: { type: String, required: true, enum: PRODUCT_IMAGE_TYPES },
  data: { type: Buffer, required: true },
  size: { type: Number, required: true, min: 1 },
  width: { type: Number, required: true, min: 1 },
  height: { type: Number, required: true, min: 1 },
  // Huella del archivo: la misma foto subida dos veces se guarda una sola vez.
  sha256: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  // De dónde salió: un archivo de la compu (o pegado) o un link de otro sitio.
  source: {
    kind: { type: String, enum: ["archivo", "link"], default: "archivo" },
    url: { type: String, default: null, maxLength: 2000 },
  },
  uploadedByEmail: { type: String, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

productImageSchema.index({ sha256: 1 }, { unique: true });
// Selector del panel: las más nuevas primero.
productImageSchema.index({ createdAt: -1 });

export default mongoose.model("ProductImage", productImageSchema);
