import Setting from "../models/setting.model.js";

// Opciones de cuotas que se pueden ofrecer.
export const INSTALLMENT_OPTIONS = [3, 6, 12];
const DEFAULT_PAYMENTS = { installments: { enabled: false, max: 3 } };

// Las vistas leen los ajustes en cada página: se guardan unos segundos en memoria para no
// consultar la base en cada visita. Al guardarlos desde el panel, la copia se renueva.
const CACHE_MS = 30 * 1000;
let cached = null;
let cachedAt = 0;

const toPayments = (doc) => ({
  installments: {
    enabled: Boolean(doc?.installments?.enabled),
    max: INSTALLMENT_OPTIONS.includes(doc?.installments?.max) ? doc.installments.max : DEFAULT_PAYMENTS.installments.max,
  },
});

export const getPaymentSettings = async () => {
  if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
  const doc = await Setting.findOne({ key: "pagos" }).lean();
  cached = toPayments(doc);
  cachedAt = Date.now();
  return cached;
};

export class SettingsInputError extends Error {}

// Valida lo que manda el panel: solo los dos campos esperados, con su tipo exacto.
export const updatePaymentSettings = async (body) => {
  const input = body?.installments;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new SettingsInputError("Faltan los datos de las cuotas");
  const extra = Object.keys(input).filter((key) => !["enabled", "max"].includes(key));
  if (extra.length) throw new SettingsInputError(`Campos desconocidos: ${extra.join(", ")}`);
  if (typeof input.enabled !== "boolean") throw new SettingsInputError("Indicá si las cuotas están activas (sí o no)");
  const max = Number(input.max);
  if (!Number.isInteger(max) || !INSTALLMENT_OPTIONS.includes(max)) {
    throw new SettingsInputError(`La cantidad de cuotas puede ser ${INSTALLMENT_OPTIONS.join(", ")}`);
  }
  const doc = await Setting.findOneAndUpdate(
    { key: "pagos" },
    { $set: { "installments.enabled": input.enabled, "installments.max": max } },
    { upsert: true, returnDocument: "after", runValidators: true }
  ).lean();
  cached = toPayments(doc);
  cachedAt = Date.now();
  return cached;
};

// Para los tests: que cada uno arranque leyendo la base.
export const clearSettingsCache = () => {
  cached = null;
  cachedAt = 0;
};
