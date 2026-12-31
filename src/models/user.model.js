import mongoose from "mongoose";
import { ROLES } from "../utils/roles.js";

// Una dirección guardada, con quién recibe. Los mismos datos que pide el checkout a domicilio.
const addressSchema = new mongoose.Schema({
  label: { type: String, default: "", maxLength: 30 },
  name: { type: String, required: true, maxLength: 80 },
  phone: { type: String, required: true, maxLength: 20 },
  street: { type: String, required: true, maxLength: 80 },
  number: { type: String, required: true, maxLength: 10 },
  floor: { type: String, default: "", maxLength: 20 },
  city: { type: String, required: true, maxLength: 60 },
  province: { type: String, required: true },
  postalCode: { type: String, required: true, maxLength: 8 },
  notes: { type: String, default: "", maxLength: 200 }
});

const userSchema = new mongoose.Schema({
  first_name: { type: String, required: true, trim: true, maxLength: 50 },
  last_name: { type: String, required: true, trim: true, maxLength: 50 },
  email: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    lowercase: true,
    match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
  },
  // select: false evita que el hash viaje en cualquier consulta que no lo pida explicitamente.
  password: { type: String, required: true, select: false },
  // Comprador, ventas y despacho, o administrador general (ver utils/roles.js).
  role: { type: String, enum: ROLES, default: "user" },
  // Versión de las sesiones: cada token guarda la que había al iniciar sesión.
  // Recuperar la contraseña la sube y los tokens anteriores dejan de valer.
  sessionVersion: { type: Number, default: 0, min: 0 },
  // Email confirmado con el link del registro. Sin valor por defecto a propósito: las cuentas
  // anteriores a la verificación no tienen el campo y cuentan como confirmadas; solo el
  // registro crea cuentas con false (ver isEmailVerified en utils/emailVerification.js).
  emailVerified: { type: Boolean },
  // Último email con novedades de sus favoritos: como mucho uno cada 12 horas.
  favoritesNotifiedAt: { type: Date, default: null },
  // Direcciones guardadas, la primera es la principal (ver services/addresses.service.js).
  // select: false, como la contraseña: no viajan en las consultas que no las piden.
  addresses: { type: [addressSchema], select: false },
  cart:{ type: mongoose.Schema.Types.ObjectId, ref: "Cart" }
}, { timestamps: true });

// Equipo de la tienda en el panel de usuarios: las pocas cuentas con rol de ventas o administrador.
userSchema.index({ role: 1 });

const User = mongoose.model("User", userSchema);

export default User;
