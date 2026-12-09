import mongoose from "mongoose";

// Ajustes de la tienda que cambia el administrador desde el panel, sin tocar el código.
// Un documento por tema, identificado por su clave (por ahora solo "pagos").
const settingSchema = new mongoose.Schema({
  key: { type: String, required: true, enum: ["pagos"] },
  // Cuotas sin interés: apagadas hasta que el administrador las active y las configure
  // también en su cuenta de Mercado Pago (la tienda solo las anuncia y limita la cantidad).
  installments: {
    enabled: { type: Boolean, default: false },
    max: { type: Number, enum: [3, 6, 12], default: 3 }
  }
}, { timestamps: true });

settingSchema.index({ key: 1 }, { unique: true });

export default mongoose.model("Setting", settingSchema);
