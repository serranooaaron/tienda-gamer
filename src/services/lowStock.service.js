// Stock bajo: los productos a la venta con 3 unidades o menos (el mismo umbral que muestra
// "Últimas unidades" en las tarjetas), con cuántas personas los tienen en favoritos.
//
// - lowStockReport: la lista del panel de productos, siempre al día.
// - sweepLowStockAlerts: un email a los administradores generales cuando un producto entra en
//   stock bajo. Avisa una vez por bajada: al reponerlo (más de 3 unidades) se puede volver a avisar.
import mongoose from "mongoose";
import Favorite from "../models/favorite.model.js";
import Product from "../models/product.model.js";
import User from "../models/user.model.js";
import { lowStockEmail } from "../utils/lowStockEmails.js";
import { appUrl, mailer } from "../utils/mailer.js";

export const LOW_STOCK = 3;
export const REPORT_LIMIT = 50;

// Cuántas personas guardaron cada producto: Map<id, cantidad>.
const favoritesCount = async (ids) => {
  if (!ids.length) return new Map();
  const rows = await Favorite.aggregate([
    { $match: { product: { $in: ids } } },
    { $group: { _id: "$product", count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), row.count]));
};

const withFavorites = async (products) => {
  const counts = await favoritesCount(products.map((product) => product._id));
  return products.map((product) => ({ ...product, favorites: counts.get(String(product._id)) ?? 0 }));
};

export const lowStockReport = async () => {
  const products = await Product.find({ status: true, stock: mongoose.trusted({ $lte: LOW_STOCK }) })
    .select("title code stock price brand category")
    .sort({ stock: 1, title: 1 })
    .limit(REPORT_LIMIT)
    .lean();
  // Primero los agotados; entre los que tienen las mismas unidades, los que más gente espera.
  return (await withFavorites(products)).sort((a, b) => a.stock - b.stock || b.favorites - a.favorites || a.title.localeCompare(b.title, "es"));
};

let sweeping = false;

// Devuelve cuántos productos se avisaron. Si ningún email sale, los productos no quedan
// marcados y se avisan en la vuelta siguiente.
export const sweepLowStockAlerts = async () => {
  if (sweeping) return 0;
  sweeping = true;
  try {
    // Repuestos (o pausados): se pueden volver a avisar cuando bajen de nuevo.
    await Product.updateMany(
      { lowStockAlerted: true, $or: [{ stock: mongoose.trusted({ $gt: LOW_STOCK }) }, { status: false }] },
      { $set: { lowStockAlerted: false } },
    );

    const candidates = await Product.find({ status: true, stock: mongoose.trusted({ $lte: LOW_STOCK }), lowStockAlerted: mongoose.trusted({ $ne: true }) })
      .select("_id").limit(REPORT_LIMIT).lean();
    if (!candidates.length) return 0;

    // Se reserva cada producto antes de mandar: dos barridos a la vez no avisan dos veces.
    const claimed = [];
    for (const { _id } of candidates) {
      const product = await Product.findOneAndUpdate(
        { _id, lowStockAlerted: mongoose.trusted({ $ne: true }) },
        { $set: { lowStockAlerted: true } },
        { returnDocument: "after", projection: { title: 1, code: 1, stock: 1 } },
      ).lean();
      if (product) claimed.push(product);
    }
    if (!claimed.length) return 0;

    const admins = await User.find({ role: "admin" }).select("first_name last_name email").lean();
    const items = (await withFavorites(claimed)).sort((a, b) => a.stock - b.stock || b.favorites - a.favorites);
    const base = appUrl();
    const results = await Promise.allSettled(admins.map((admin) => mailer.send({
      to: admin.email,
      name: `${admin.first_name} ${admin.last_name}`,
      ...lowStockEmail({ user: admin, products: items, base }),
    })));
    results.filter((result) => result.status === "rejected")
      .forEach((result) => console.error(`No se pudo avisar el stock bajo: ${result.reason?.message}`));

    // Sin ningún email enviado, el aviso queda pendiente para la vuelta siguiente.
    if (!results.some((result) => result.status === "fulfilled")) {
      await Product.updateMany({ _id: mongoose.trusted({ $in: claimed.map((product) => product._id) }) }, { $set: { lowStockAlerted: false } });
      return 0;
    }
    return claimed.length;
  } finally {
    sweeping = false;
  }
};
