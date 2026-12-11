import Setting from "../models/setting.model.js";
import { METHOD_IDS, SHIPPING_METHODS, ZONES, ZONE_IDS } from "../utils/shipping.js";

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
  cachedShipping = null;
  cachedShippingAt = 0;
};

// Envíos. Tarifas de ejemplo en pesos, editables desde el panel. El retiro en el local no tiene
// costo y no lleva tarifas.
export const DEFAULT_SHIPPING = {
  freeFrom: 500000,
  pickup: { address: "", hours: "" },
  methods: {
    "correo-domicilio": { enabled: true, rates: { caba: 7900, pba: 9900, interior: 13900 } },
    "correo-sucursal": { enabled: true, rates: { caba: 5900, pba: 6900, interior: 9900 } },
    "andreani-domicilio": { enabled: true, rates: { caba: 8900, pba: 11500, interior: 15900 } },
    "retiro-local": { enabled: true },
  },
};
const MAX_RATE = 1_000_000;
const MAX_FREE_FROM = 100_000_000;

let cachedShipping = null;
let cachedShippingAt = 0;

// Completa con los valores por defecto lo que falte o no sea válido en lo guardado.
const toShipping = (doc) => {
  const saved = doc?.shipping ?? {};
  const methods = Object.fromEntries(METHOD_IDS.map((id) => {
    const fallback = DEFAULT_SHIPPING.methods[id];
    const stored = saved.methods?.[id];
    const method = { enabled: typeof stored?.enabled === "boolean" ? stored.enabled : fallback.enabled };
    if (fallback.rates) {
      method.rates = Object.fromEntries(ZONE_IDS.map((zone) => {
        const rate = stored?.rates?.[zone];
        return [zone, Number.isInteger(rate) && rate >= 0 && rate <= MAX_RATE ? rate : fallback.rates[zone]];
      }));
    }
    return [id, method];
  }));
  return {
    freeFrom: Number.isInteger(saved.freeFrom) && saved.freeFrom >= 0 ? saved.freeFrom : DEFAULT_SHIPPING.freeFrom,
    pickup: {
      address: typeof saved.pickup?.address === "string" ? saved.pickup.address : "",
      hours: typeof saved.pickup?.hours === "string" ? saved.pickup.hours : "",
    },
    methods,
  };
};

export const getShippingSettings = async () => {
  if (cachedShipping && Date.now() - cachedShippingAt < CACHE_MS) return cachedShipping;
  const doc = await Setting.findOne({ key: "envios" }).lean();
  cachedShipping = toShipping(doc);
  cachedShippingAt = Date.now();
  return cachedShipping;
};

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const onlyKeys = (value, allowed, what) => {
  const extra = Object.keys(value).filter((key) => !allowed.includes(key));
  if (extra.length) throw new SettingsInputError(`Campos desconocidos en ${what}: ${extra.join(", ")}`);
};
const amount = (value, max, what) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (!Number.isInteger(number) || number < 0 || number > max) {
    throw new SettingsInputError(`${what} tiene que ser un monto entero entre $0 y $${max.toLocaleString("es-AR")}`);
  }
  return number;
};
const shortText = (value, what) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new SettingsInputError(`${what} tiene que ser texto`);
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length > 120) throw new SettingsInputError(`${what} puede tener hasta 120 caracteres`);
  return clean;
};

// Valida lo que manda el panel: todas las formas de entrega, cada una con sus tarifas por zona.
export const updateShippingSettings = async (body) => {
  if (!isPlainObject(body)) throw new SettingsInputError("Faltan los datos de envío");
  onlyKeys(body, ["freeFrom", "pickup", "methods"], "envíos");
  const freeFrom = amount(body.freeFrom, MAX_FREE_FROM, "El envío gratis");
  const pickup = isPlainObject(body.pickup) ? body.pickup : {};
  onlyKeys(pickup, ["address", "hours"], "el local");
  if (!isPlainObject(body.methods)) throw new SettingsInputError("Faltan las formas de entrega");
  onlyKeys(body.methods, METHOD_IDS, "las formas de entrega");

  const methods = {};
  for (const method of SHIPPING_METHODS) {
    const input = body.methods[method.id];
    if (!isPlainObject(input)) throw new SettingsInputError(`Faltan los datos de ${method.label}`);
    onlyKeys(input, method.kind === "retiro" ? ["enabled"] : ["enabled", "rates"], method.label);
    if (typeof input.enabled !== "boolean") throw new SettingsInputError(`Indicá si ${method.label} está activo (sí o no)`);
    methods[method.id] = { enabled: input.enabled };
    if (method.kind !== "retiro") {
      if (!isPlainObject(input.rates)) throw new SettingsInputError(`Faltan las tarifas de ${method.label}`);
      onlyKeys(input.rates, ZONE_IDS, `las tarifas de ${method.label}`);
      methods[method.id].rates = Object.fromEntries(ZONES.map((zone) => [zone.id, amount(input.rates[zone.id], MAX_RATE, `${method.label} (${zone.label})`)]));
    }
  }
  if (!Object.values(methods).some((method) => method.enabled)) throw new SettingsInputError("Dejá activa al menos una forma de entrega");

  const doc = await Setting.findOneAndUpdate(
    { key: "envios" },
    {
      $set: {
        shipping: {
          freeFrom,
          pickup: { address: shortText(pickup.address, "La dirección del local"), hours: shortText(pickup.hours, "El horario del local") },
          methods,
        },
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  ).lean();
  cachedShipping = toShipping(doc);
  cachedShippingAt = Date.now();
  return cachedShipping;
};
