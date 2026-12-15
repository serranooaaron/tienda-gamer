// Datos bancarios para el pago por transferencia.
//
// Quién: solo el administrador general, desde el panel.
// Cómo se protege que nadie cambie el CBU para desviar pagos:
// 1. Al guardar se vuelve a pedir la contraseña (una sesión abierta en otra compu no alcanza),
//    con el mismo límite de intentos que el ingreso.
// 2. El cambio queda pendiente hasta que el administrador toca el link que le llega por email
//    (vence a los 30 minutos y solo sirve para quien lo pidió). Hasta entonces se muestra la
//    cuenta anterior.
// 3. Al aplicarse, les llega un aviso a todos los administradores con el CBU viejo y el nuevo.
// 4. Pedido, cambio y encendido quedan en el registro de cambios.
// 5. Cada compra guarda una copia de los datos que vio el comprador.
import crypto from "node:crypto";
import mongoose from "mongoose";
import AuditLog from "../models/auditLog.model.js";
import BankChange from "../models/bankChange.model.js";
import Setting from "../models/setting.model.js";
import User from "../models/user.model.js";
import { isValidPassword } from "../utils/auth.js";
import { BankInputError, maskCbu, readBankAccount } from "../utils/bankAccount.js";
import { bankChangeConfirmEmail, bankChangedEmail } from "../utils/bankEmails.js";
import { createLoginLimiter, waitMessage } from "../utils/loginLimiter.js";
import { appUrl, mailer } from "../utils/mailer.js";

export const BANK_CHANGE_MINUTES = 30;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
const CACHE_MS = 30 * 1000;
const ACCOUNT_FIELDS = ["holder", "bankName", "cbu", "alias", "cuit"];

export class BankError extends Error {
  constructor(status, message, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

// Intentos de contraseña al cambiar los datos: 5 por cuenta cada 15 minutos, como el ingreso.
export const bankPasswordLimiter = createLoginLimiter();

let cached = null;
let cachedAt = 0;
export const clearBankCache = () => {
  cached = null;
  cachedAt = 0;
};

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");
const accountOf = (bank) => (bank?.cbu ? Object.fromEntries(ACCOUNT_FIELDS.map((key) => [key, bank[key] ?? ""])) : null);

export const getBankSettings = async () => {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const doc = await Setting.findOne({ key: "banco" }).lean();
  const account = accountOf(doc?.bank);
  cached = {
    account,
    configured: Boolean(account),
    enabled: Boolean(doc?.bank?.enabled && account),
    changedAt: doc?.bank?.changedAt ?? null,
    changedByEmail: doc?.bank?.changedByEmail ?? null,
  };
  cachedAt = Date.now();
  return cached;
};

// ¿Se ofrece la transferencia en el checkout?
export const transferAvailable = async () => (await getBankSettings()).enabled;

const audit = (actor, action, { before = null, after = null, ip = null } = {}) => AuditLog.create({
  action,
  actor: actor.id,
  actorEmail: actor.email,
  target: { kind: "ajuste", id: actor.id, label: "Datos bancarios" },
  before,
  after,
  ip: ip ? String(ip).slice(0, 64) : null,
});

// Paso 1: valida, comprueba la contraseña y manda el link de confirmación.
export const requestBankChange = async ({ actor, password, account, ip }) => {
  const attempt = { ip, body: { email: actor.email } };
  const wait = bankPasswordLimiter.retryAfter(attempt);
  if (wait) throw new BankError(429, waitMessage(wait, "Demasiados intentos con la contraseña"));

  let data;
  try {
    data = readBankAccount(account);
  } catch (error) {
    if (error instanceof BankInputError) throw new BankError(400, error.message, error.field);
    throw error;
  }

  const user = await User.findById(actor.id).select("+password first_name last_name email role").lean();
  if (!user || user.role !== "admin") throw new BankError(403, "Solo el administrador general cambia los datos bancarios");
  if (typeof password !== "string" || !password || !(await isValidPassword(password, user.password))) {
    bankPasswordLimiter.fail(attempt);
    throw new BankError(401, "La contraseña no es correcta", "password");
  }
  bankPasswordLimiter.succeed(attempt);

  const base = appUrl();
  if (!base) throw new BankError(500, "Falta APP_URL: no se puede armar el link de confirmación");
  const token = crypto.randomBytes(32).toString("base64url");
  // Un pedido nuevo reemplaza al anterior de la misma persona.
  await BankChange.deleteMany({ requestedBy: user._id });
  await BankChange.create({
    tokenHash: hashToken(token),
    requestedBy: user._id,
    requestedByEmail: user.email,
    data,
    ip: ip ? String(ip).slice(0, 64) : null,
    expiresAt: new Date(Date.now() + BANK_CHANGE_MINUTES * 60 * 1000),
  });
  await audit(actor, "banco.pedido", { after: `${data.holder} · CBU ${maskCbu(data.cbu)}`, ip });

  await mailer.send({
    to: user.email,
    name: `${user.first_name} ${user.last_name}`,
    ...bankChangeConfirmEmail({ user, base, data, link: `${base}/admin/datos-bancarios/confirmar?token=${token}`, minutes: BANK_CHANGE_MINUTES }),
  });
  return { email: user.email, minutes: BANK_CHANGE_MINUTES };
};

const pendingFilter = (token, actorId) => ({
  tokenHash: hashToken(token),
  requestedBy: actorId,
  // El $gt es nuestro (sanitizeFilter lo trataría como texto): el valor es una fecha del servidor.
  expiresAt: mongoose.trusted({ $gt: new Date() }),
});

// Pedido vigente para mostrar en la página de confirmación, o null. No lo consume.
export const findPendingChange = async ({ token, actorId }) => {
  if (typeof token !== "string" || !TOKEN_FORMAT.test(token) || !mongoose.Types.ObjectId.isValid(actorId)) return null;
  return BankChange.findOne(pendingFilter(token, actorId)).lean();
};

// Paso 2: el administrador que lo pidió confirma con el link. De dos confirmaciones a la vez, gana una.
export const confirmBankChange = async ({ actor, token, ip }) => {
  if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) throw new BankError(400, "El link no es válido");
  const pending = await BankChange.findOneAndDelete(pendingFilter(token, actor.id)).lean();
  if (!pending) throw new BankError(400, "El link venció, ya se usó o lo pidió otra persona. Cargá los datos de nuevo");

  const previous = await Setting.findOne({ key: "banco" }).lean();
  const before = accountOf(previous?.bank);
  const now = new Date();
  const set = Object.fromEntries(ACCOUNT_FIELDS.map((key) => [`bank.${key}`, pending.data[key] ?? ""]));
  await Setting.findOneAndUpdate(
    { key: "banco" },
    { $set: { ...set, "bank.changedAt": now, "bank.changedByEmail": actor.email } },
    { upsert: true, runValidators: true },
  );
  clearBankCache();
  await audit(actor, "banco.cambiado", {
    before: before ? `${before.holder} · CBU ${maskCbu(before.cbu)}` : null,
    after: `${pending.data.holder} · CBU ${maskCbu(pending.data.cbu)}`,
    ip,
  });

  // Aviso a todos los administradores. Si un email falla, el cambio ya está hecho y registrado.
  const admins = await User.find({ role: "admin" }).select("first_name last_name email").lean();
  const base = appUrl();
  await Promise.all(admins.map((admin) => mailer.send({
    to: admin.email,
    name: `${admin.first_name} ${admin.last_name}`,
    ...bankChangedEmail({ user: admin, base, actorEmail: actor.email, before, after: pending.data, at: now, ip }),
  }).catch((error) => console.error(`No se pudo avisar el cambio de datos bancarios a ${admin.email}: ${error.message}`))));
  return getBankSettings();
};

// Ofrecer o no la transferencia. Apagarla no pide nada: es el camino seguro ante cualquier duda.
export const setTransferEnabled = async ({ actor, enabled, ip }) => {
  if (typeof enabled !== "boolean") throw new BankError(400, "Indicá si la transferencia está activa (sí o no)");
  const settings = await getBankSettings();
  if (enabled && !settings.configured) throw new BankError(409, "Primero cargá y confirmá los datos de la cuenta");
  if (settings.enabled === enabled) return settings;
  await Setting.findOneAndUpdate({ key: "banco" }, { $set: { "bank.enabled": enabled } }, { upsert: true });
  clearBankCache();
  await audit(actor, "banco.activado", { before: settings.enabled ? "activa" : "apagada", after: enabled ? "activa" : "apagada", ip });
  return getBankSettings();
};

// Últimos movimientos de los datos bancarios, para el panel.
export const bankHistory = () => AuditLog.find({ action: mongoose.trusted({ $in: ["banco.pedido", "banco.cambiado", "banco.activado"] }) })
  .sort({ createdAt: -1 }).limit(10).lean();
