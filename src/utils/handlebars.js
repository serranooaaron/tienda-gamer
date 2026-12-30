import { CATEGORIES, subcategoryLabel } from "../../public/js/catalogSchema.js";
import { priceDrop } from "./priceHistory.js";
import { exactMoney } from "./money.js";
// Helpers disponibles en todas las vistas de Handlebars.
const moneyFormatter = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  maximumFractionDigits: 0
});

const shortDateFormatter = new Intl.DateTimeFormat("es-AR", {
  day: "numeric",
  month: "short",
  timeZone: "America/Argentina/Buenos_Aires"
});

const dateFormatter = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Argentina/Buenos_Aires"
});

const mediumDateFormatter = new Intl.DateTimeFormat("es-AR", {
  dateStyle: "medium",
  timeZone: "America/Argentina/Buenos_Aires"
});

const scoreFormatter = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// Las etiquetas salen de la definición del catálogo: un solo lugar para nombres de categoría.
export const CATEGORY_LABELS = Object.fromEntries(Object.entries(CATEGORIES).map(([key, value]) => [key, value.label]));

export default {
  eq: (a, b) => String(a) === String(b),
  // El último argumento es el objeto de opciones de Handlebars: no cuenta.
  or: (...args) => args.slice(0, -1).some(Boolean),
  and: (...args) => args.slice(0, -1).every(Boolean),
  gt: (a, b) => Number(a) > Number(b),
  lte: (a, b) => Number(a) <= Number(b),
  // ¿La lista tiene el id? (por ejemplo, los favoritos de quien mira la página).
  includes: (list, value) => Array.isArray(list) && list.includes(String(value)),
  startsWith: (value, prefix) => typeof value === "string" && value.startsWith(prefix),
  money: (value) => moneyFormatter.format(Number(value) || 0),
  // Lo que se transfiere y se busca en la cuenta: con centavos si los tiene.
  exactMoney: (value) => exactMoney(value),
  multiply: (a, b) => Number(a) * Number(b),
  // Posición para leer ("1 de 5"): el índice de Handlebars empieza en 0.
  inc: (value) => Number(value) + 1,
  // Valor de cada cuota: el precio dividido en partes iguales.
  installment: (price, count) => Number(price) / Number(count),
  // "12 nov": fechas cortas para el historial de precios.
  shortDate: (value) => shortDateFormatter.format(new Date(value)),
  // Baja de precio real de un producto (ver src/utils/priceHistory.js), o nada.
  priceDrop: (product) => priceDrop(product),
  dateTime: (value) => dateFormatter.format(new Date(value)),
  mediumDate: (value) => mediumDateFormatter.format(new Date(value)),
  // Promedio de las reseñas: siempre con un decimal ("4,0").
  score: (value) => scoreFormatter.format(Number(value) || 0),
  isoDate: (value) => new Date(value).toISOString(),
  categoryLabel: (value) => CATEGORY_LABELS[value] || value,
  subcategoryLabel: (category, subcategory) => subcategoryLabel(category, subcategory),
  initials: (name = "") =>
    name
      .split(/\s+/)
      .map((word) => word[0])
      .join("")
      .slice(0, 2)
      .toUpperCase(),
  json: (value) => JSON.stringify(value),
  encode: (value) => encodeURIComponent(value ?? "")
};
