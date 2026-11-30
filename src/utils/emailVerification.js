// Confirmar el email de una cuenta nueva: link de un solo uso que vence a las 48 horas.
// El token viaja solo en el link del email; en la base queda su hash SHA-256.
import crypto from "node:crypto";
import mongoose from "mongoose";
import EmailVerification from "../models/emailVerification.model.js";
import User from "../models/user.model.js";
import { appUrl, escapeHtml, mailer } from "./mailer.js";

export const VERIFY_HOURS = 48;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

// Solo una cuenta creada con emailVerified: false está sin confirmar. Las cuentas que ya
// existían antes de este cambio no tienen el campo y cuentan como confirmadas.
export const isEmailVerified = (user) => user?.emailVerified !== false;

// Crea un link nuevo (borrando los anteriores de esa cuenta) y envía el email.
export const sendVerificationEmail = async (user) => {
  const base = appUrl();
  if (!base) throw new Error("Falta APP_URL: no se puede armar el link para confirmar el email");
  const token = crypto.randomBytes(32).toString("base64url");
  await EmailVerification.deleteMany({ user: user._id });
  await EmailVerification.create({
    user: user._id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + VERIFY_HOURS * 60 * 60 * 1000),
  });

  const link = `${base}/verificar?token=${token}`;
  const greeting = `Hola, ${user.first_name}:`;
  await mailer.send({
    to: user.email,
    name: `${user.first_name} ${user.last_name}`,
    subject: "Confirma tu email · Tienda Gamer",
    text: `${greeting}\n\nConfirma tu email para poder pagar tus compras. Entra a este link (vence en ${VERIFY_HOURS} horas):\n${link}\n\nSi no creaste una cuenta en Tienda Gamer, ignora este email.`,
    html: `<p>${escapeHtml(greeting)}</p><p>Confirma tu email para poder pagar tus compras. El link vence en ${VERIFY_HOURS} horas.</p><p><a href="${escapeHtml(link)}">Confirmar mi email</a></p><p>Si no creaste una cuenta en Tienda Gamer, ignora este email.</p>`,
  });
};

// El $gt es nuestro (sanitizeFilter lo trataría como texto): el valor es una fecha del servidor.
const validFilter = (token) => ({ tokenHash: hashToken(token), expiresAt: mongoose.trusted({ $gt: new Date() }) });

// Link vigente para un token, o null. No lo consume: sirve para mostrar la página.
export const findValidVerification = async (token) => {
  if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) return null;
  return EmailVerification.findOne(validFilter(token)).lean();
};

// También la usa "olvidé mi contraseña": abrir el link de ese email prueba lo mismo.
export const markEmailVerified = async (userId) => {
  await EmailVerification.deleteMany({ user: userId });
  return User.findByIdAndUpdate(userId, { $set: { emailVerified: true } }, { returnDocument: "after" }).lean();
};

// Consume el link y marca la cuenta como confirmada. Devuelve el usuario, o null si el link
// no sirve. De dos usos simultáneos del mismo link, gana uno.
export const confirmEmail = async (token) => {
  if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) return null;
  const pending = await EmailVerification.findOneAndDelete(validFilter(token)).lean();
  if (!pending) return null;
  return markEmailVerified(pending.user);
};
