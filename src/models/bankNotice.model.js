import mongoose from "mongoose";

// Aviso de un cambio de datos bancarios que todavía no le llegó a un administrador. Se guarda
// antes de mandarlo: si el envío falla, queda acá y se reintenta, en vez de perderse. Se borra al
// salir bien. Si después de varios intentos sigue fallando, queda en el registro de cambios del
// panel y se deja de reintentar; el documento se borra solo a los 7 días.
const bankNoticeSchema = new mongoose.Schema({
  // Quién confirmó el cambio: si el aviso no sale, el registro queda a su nombre.
  changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  changedByEmail: { type: String, required: true },
  to: { type: String, required: true },
  name: { type: String, default: "" },
  subject: { type: String, required: true },
  html: { type: String, required: true },
  text: { type: String, required: true },
  attempts: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: () => new Date() },
  lastError: { type: String, default: null, maxLength: 300 },
  gaveUpAt: { type: Date, default: null },
  expiresAt: { type: Date, default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
}, { timestamps: { createdAt: true, updatedAt: false } });

bankNoticeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
bankNoticeSchema.index({ gaveUpAt: 1, nextAttemptAt: 1 });

export default mongoose.model("BankNotice", bankNoticeSchema);
