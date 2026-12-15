import mongoose from "mongoose";

// Cambio de los datos bancarios esperando la confirmación por email del administrador que lo
// pidió. El token viaja solo en el link; acá queda su hash. Vence a los 30 minutos (TTL).
const bankChangeSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  requestedByEmail: { type: String, required: true },
  data: {
    holder: { type: String, required: true },
    bankName: { type: String, required: true },
    cbu: { type: String, required: true },
    alias: { type: String, default: "" },
    cuit: { type: String, required: true },
  },
  ip: { type: String, default: null },
  expiresAt: { type: Date, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

bankChangeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
bankChangeSchema.index({ requestedBy: 1 });

export default mongoose.model("BankChange", bankChangeSchema);
