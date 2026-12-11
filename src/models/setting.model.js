import mongoose from "mongoose";

// Ajustes de la tienda que cambia el administrador desde el panel, sin tocar el código.
// Un documento por tema, identificado por su clave: "pagos" o "envios".
const settingSchema = new mongoose.Schema({
  key: { type: String, required: true, enum: ["pagos", "envios"] },
  // Cuotas sin interés: apagadas hasta que el administrador las active y las configure
  // también en su cuenta de Mercado Pago (la tienda solo las anuncia y limita la cantidad).
  installments: {
    enabled: { type: Boolean, default: false },
    max: { type: Number, enum: [3, 6, 12], default: 3 }
  },
  // Envíos: tarifas por forma de entrega y zona, envío gratis desde un monto y datos del local.
  // Lo valida settings.service antes de guardar; acá queda la forma general.
  shipping: {
    freeFrom: { type: Number, min: 0 },
    pickup: {
      address: { type: String, maxLength: 120 },
      hours: { type: String, maxLength: 120 }
    },
    methods: { type: mongoose.Schema.Types.Mixed }
  }
}, { timestamps: true });

settingSchema.index({ key: 1 }, { unique: true });

export default mongoose.model("Setting", settingSchema);
