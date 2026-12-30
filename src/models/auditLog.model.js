import mongoose from "mongoose";

// Registro de cambios sensibles hechos desde el panel: quién, qué, cuándo y desde dónde.
// Solo se agregan entradas; ninguna ruta las edita ni las borra.
export const AUDIT_ACTIONS = [
  "rol.cambiado",
  // Datos bancarios: pedido de cambio (antes de confirmar por email), cambio aplicado y
  // transferencia ofrecida o no en el checkout. Aviso fallido: el email del cambio no le llegó a
  // un administrador después de todos los reintentos.
  "banco.pedido", "banco.cambiado", "banco.activado", "banco.aviso-fallido",
  // Transferencias revisadas por ventas o el administrador.
  "pago.confirmado", "pago.rechazado",
  // Arrepentimientos: transferencia devuelta, o cerrada porque el pago nunca se acreditó.
  "pago.devuelto", "pago.sin-acreditar",
  // Cupones de descuento: alta y activación o desactivación.
  "cupon.creado", "cupon.activado",
  // Reseñas ocultadas o vueltas a mostrar por el administrador.
  "resena.ocultada", "resena.restaurada",
];

const auditLogSchema = new mongoose.Schema({
  action: { type: String, required: true, enum: AUDIT_ACTIONS },
  // Quién lo hizo. El email se copia: si la cuenta se borra, el registro sigue diciendo quién fue.
  actor: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  actorEmail: { type: String, required: true },
  // Sobre qué: una cuenta, una compra, un ajuste. label es lo que se muestra (email, código).
  target: {
    kind: { type: String, required: true, enum: ["usuario", "ajuste", "compra", "cupon", "resena"] },
    id: { type: mongoose.Schema.Types.ObjectId, required: true },
    label: { type: String, required: true },
  },
  before: { type: String, default: null, maxLength: 200 },
  after: { type: String, default: null, maxLength: 200 },
  ip: { type: String, default: null, maxLength: 64 },
}, { timestamps: { createdAt: true, updatedAt: false } });

// Historial del panel: lo más nuevo primero, por tipo de cambio.
auditLogSchema.index({ action: 1, createdAt: -1 });

export default mongoose.model("AuditLog", auditLogSchema);
