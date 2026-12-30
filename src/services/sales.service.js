// Registro de ventas para el panel de administración: resumen del período, lo más vendido y el
// listado de compras de todos los clientes, con filtros y paginación del lado del servidor.
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import User from "../models/user.model.js";
import { escapeRegex } from "../utils/regex.js";

export const SALES_PAGE_SIZE = 25;
const MAX_PAGE = 1000;
const DAY = 24 * 60 * 60 * 1000;
// Argentina no tiene horario de verano: "hoy" empieza a las 00:00 de UTC-3.
const AR_OFFSET_MS = 3 * 60 * 60 * 1000;

export const SALES_PERIODS = [
  { value: "hoy", label: "Hoy" },
  { value: "7d", label: "Últimos 7 días" },
  { value: "30d", label: "Últimos 30 días" },
  { value: "todo", label: "Todo" },
];

export const SALES_STATUSES = [
  { value: "", label: "Todos los estados" },
  { value: "pagada", label: "Pagadas" },
  { value: "pendiente", label: "Pendientes" },
  { value: "por-confirmar", label: "Esperando confirmación" },
  { value: "arrepentimiento", label: "Con arrepentimiento" },
  { value: "cancelada", label: "Canceladas" },
  { value: "demo", label: "Demostración" },
];

// Comienzo del día de hoy en Argentina, como fecha UTC.
export const startOfTodayAR = (now = new Date()) => {
  const local = new Date(now.getTime() - AR_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + AR_OFFSET_MS);
};

const periodStart = (period, now) => {
  if (period === "hoy") return startOfTodayAR(now);
  if (period === "7d") return new Date(now.getTime() - 7 * DAY);
  if (period === "30d") return new Date(now.getTime() - 30 * DAY);
  return null;
};

// Lee los filtros de la URL. Cualquier valor que no esté en las listas se ignora.
export const readSalesFilters = (query = {}) => {
  const pick = (value, options, fallback) => (typeof value === "string" && options.some((option) => option.value === value) ? value : fallback);
  const page = Number.parseInt(query.page, 10);
  return {
    period: pick(query.periodo, SALES_PERIODS, "30d"),
    status: pick(query.estado, SALES_STATUSES, ""),
    q: typeof query.q === "string" ? query.q.trim().slice(0, 60) : "",
    page: Number.isInteger(page) && page > 0 ? Math.min(page, MAX_PAGE) : 1,
  };
};

// Los operadores los arma el servidor: se marcan como confiables para sanitizeFilter.
const periodMatch = (period, now) => {
  const start = periodStart(period, now);
  return start ? { createdAt: mongoose.trusted({ $gte: start }) } : {};
};

// Una venta es una compra pagada sin arrepentimiento: esa plata hay que devolverla.
const SOLD = { status: "pagada", "withdrawal.code": null };
const isPaid = { $eq: ["$status", "pagada"] };
const isWithdrawn = { $ne: [{ $ifNull: ["$withdrawal.code", null] }, null] };
const isSold = { $and: [isPaid, { $not: [isWithdrawn] }] };
const isOwed = { $and: [isPaid, isWithdrawn] };

const statusMatch = (status) => {
  if (!status) return {};
  // Las compras hechas antes de los pagos no tienen estado.
  if (status === "demo") return { status: mongoose.trusted({ $exists: false }) };
  if (status === "arrepentimiento") return { "withdrawal.code": mongoose.trusted({ $type: "string" }) };
  if (status === "pagada") return SOLD;
  return { status };
};

// Búsqueda por número de compra o por email o nombre del cliente.
const searchMatch = async (q) => {
  if (!q) return {};
  const pattern = mongoose.trusted({ $regex: escapeRegex(q), $options: "i" });
  const users = await User.find({ $or: [{ email: pattern }, { first_name: pattern }, { last_name: pattern }] }, { _id: 1 }).limit(200).lean();
  const byUser = users.length ? [{ user: mongoose.trusted({ $in: users.map((user) => user._id) }) }] : [];
  return { $or: [{ code: pattern }, ...byUser] };
};

// Resumen del período (sin el filtro de estado ni la búsqueda: es la foto de la tienda).
const summaryOf = async (match) => {
  const [result] = await Order.aggregate([
    { $match: match },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              paid: { $sum: { $cond: [isSold, 1, 0] } },
              revenue: { $sum: { $cond: [isSold, "$total", 0] } },
              // Pagadas con el arrepentimiento pedido, que todavía hay que devolver.
              withdrawn: { $sum: { $cond: [isOwed, 1, 0] } },
              withdrawnTotal: { $sum: { $cond: [isOwed, "$total", 0] } },
              // Pendientes de pago: las que esperan el pago y las transferencias por confirmar.
              pending: { $sum: { $cond: [{ $in: ["$status", ["pendiente", "por-confirmar"]] }, 1, 0] } },
              cancelled: { $sum: { $cond: [{ $eq: ["$status", "cancelada"] }, 1, 0] } },
            },
          },
        ],
        // Lo más vendido: solo cuenta lo que se pagó y no hay que devolver.
        topProducts: [
          { $match: SOLD },
          { $unwind: "$items" },
          { $group: { _id: "$items.product", title: { $last: "$items.title" }, units: { $sum: "$items.quantity" }, revenue: { $sum: { $multiply: ["$items.price", "$items.quantity"] } } } },
          { $sort: { units: -1, revenue: -1, title: 1 } },
          { $limit: 5 },
        ],
        units: [
          { $match: SOLD },
          { $unwind: "$items" },
          { $group: { _id: null, units: { $sum: "$items.quantity" } } },
        ],
      },
    },
  ]);
  const totals = result.totals[0] ?? { orders: 0, paid: 0, revenue: 0, withdrawn: 0, withdrawnTotal: 0, pending: 0, cancelled: 0 };
  return {
    ...totals,
    units: result.units[0]?.units ?? 0,
    averageTicket: totals.paid ? Math.round(totals.revenue / totals.paid) : 0,
    topProducts: result.topProducts.map(({ title, units, revenue }) => ({ title, units, revenue })),
  };
};

export const salesReport = async (filters, now = new Date()) => {
  const base = periodMatch(filters.period, now);
  const listMatch = { ...base, ...statusMatch(filters.status), ...(await searchMatch(filters.q)) };

  const [summary, total] = await Promise.all([summaryOf(base), Order.countDocuments(listMatch)]);
  const totalPages = Math.max(1, Math.ceil(total / SALES_PAGE_SIZE));
  const page = Math.min(filters.page, totalPages);
  const orders = await Order.find(listMatch)
    .sort({ createdAt: -1 })
    .skip((page - 1) * SALES_PAGE_SIZE)
    .limit(SALES_PAGE_SIZE)
    .populate("user", "first_name last_name email")
    .lean();

  return { summary, orders, total, page, totalPages };
};
