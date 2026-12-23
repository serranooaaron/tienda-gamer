// Favoritos: cada persona guarda productos y, si quiere, recibe un email cuando uno baja de
// precio o vuelve a tener stock.
//
// Los avisos salen de un barrido periódico (src/server.js), no de cada lugar que cambia un
// precio o un stock (edición, importación, compras, cancelaciones): el barrido compara el
// producto con lo que la persona ya sabe (seenPrice, seenAvailable) y no depende de por dónde
// llegó el cambio.
import mongoose from "mongoose";
import Favorite from "../models/favorite.model.js";
import Product from "../models/product.model.js";
import User from "../models/user.model.js";
import { isEmailVerified } from "../utils/emailVerification.js";
import { favoritesEmail } from "../utils/favoriteEmails.js";
import { appUrl, mailer } from "../utils/mailer.js";

export const MAX_FAVORITES = 100;
// Una baja cuenta desde el 1 %: un ajuste de centavos no amerita un email.
export const MIN_DROP = 0.01;
// Como mucho un email de favoritos cada 12 horas por persona; lo que cambie mientras tanto
// sale en el siguiente.
export const ALERT_GAP_HOURS = 12;
// Productos por email: el resto se ve en "Mis favoritos".
export const ALERT_MAX_ITEMS = 10;

export class FavoriteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Se puede comprar: está a la venta y tiene stock.
export const isAvailable = (product) => Boolean(product?.status) && Number(product?.stock) > 0;

const productId = (value) => {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new FavoriteError(404, "Ese producto no existe");
  return new mongoose.Types.ObjectId(String(value));
};

export const favoriteIdsOf = async (userId) =>
  (await Favorite.find({ user: userId }).select("product").lean()).map((item) => String(item.product));

// Guarda un producto. Si ya estaba, no cambia nada (ni el precio de referencia).
export const addFavorite = async ({ userId, productId: rawId }) => {
  const id = productId(rawId);
  const product = await Product.findOne({ _id: id, status: true }).select("price stock status").lean();
  if (!product) throw new FavoriteError(404, "Ese producto no existe o ya no está a la venta");
  if (await Favorite.exists({ user: userId, product: id })) return { created: false };
  if (await Favorite.countDocuments({ user: userId }) >= MAX_FAVORITES) {
    throw new FavoriteError(409, `Podés guardar hasta ${MAX_FAVORITES} favoritos. Quitá alguno para sumar otro`);
  }
  try {
    const result = await Favorite.updateOne(
      { user: userId, product: id },
      { $setOnInsert: { notify: true, savedPrice: product.price, seenPrice: product.price, seenAvailable: isAvailable(product) } },
      { upsert: true },
    );
    return { created: result.upsertedCount === 1 };
  } catch (error) {
    // Dos clics a la vez: el índice único deja uno solo y el otro ya lo encuentra guardado.
    if (error?.code === 11000) return { created: false };
    throw error;
  }
};

export const removeFavorite = async ({ userId, productId: rawId }) => {
  const id = productId(rawId);
  const { deletedCount } = await Favorite.deleteOne({ user: userId, product: id });
  return { removed: deletedCount === 1 };
};

// Prende o apaga los avisos de un favorito. Al prenderlos se toma el producto como está ahora:
// avisamos de lo que cambie desde ese momento, no de lo que pasó con los avisos apagados.
export const setNotify = async ({ userId, productId: rawId, notify }) => {
  const id = productId(rawId);
  if (typeof notify !== "boolean") throw new FavoriteError(400, "Indicá si querés los avisos (true o false)");
  const favorite = await Favorite.findOne({ user: userId, product: id }).lean();
  if (!favorite) throw new FavoriteError(404, "Ese producto no está en tus favoritos");
  const set = { notify };
  if (notify && !favorite.notify) {
    const product = await Product.findById(id).select("price stock status").lean();
    if (product) Object.assign(set, { seenPrice: product.price, seenAvailable: isAvailable(product) });
  }
  await Favorite.updateOne({ _id: favorite._id }, { $set: set });
  return { notify };
};

// "Mis favoritos": cada producto con su estado y cuánto cambió desde que se guardó.
export const listFavorites = async (userId) => {
  const favorites = await Favorite.find({ user: userId })
    .sort({ createdAt: -1 })
    .limit(MAX_FAVORITES)
    .populate("product", "title price stock status thumbnail brand category")
    .lean();
  // Un producto borrado deja su favorito sin producto: se limpia al pasar.
  const orphans = favorites.filter((item) => !item.product).map((item) => item._id);
  if (orphans.length) await Favorite.deleteMany({ _id: mongoose.trusted({ $in: orphans }) });

  return favorites.filter((item) => item.product).map((item) => {
    const { product } = item;
    const change = product.price - item.savedPrice;
    return {
      product,
      notify: item.notify,
      savedAt: item.createdAt,
      savedPrice: item.savedPrice,
      onSale: Boolean(product.status),
      available: isAvailable(product),
      cheaper: change < 0 ? { amount: -change, percent: Math.round((-change / item.savedPrice) * 100) } : null,
      pricier: change > 0 ? { amount: change } : null,
    };
  });
};

export const removeFavoritesOfProduct = (id) => Favorite.deleteMany({ product: id });

// ----- Avisos

// Favoritos con avisos cuyo producto cambió respecto de lo que la persona ya sabe:
// - se puede comprar y bajó al menos un 1 %, o volvió a estar disponible: hay que avisar;
// - dejó de estar disponible: solo se anota, así la vuelta del stock se avisa.
// Una suba no se avisa ni cambia la referencia: la baja se mide contra el precio que vio.
const changedFavorites = () => Favorite.aggregate([
  { $match: { notify: true } },
  {
    $lookup: {
      from: Product.collection.name,
      localField: "product",
      foreignField: "_id",
      as: "item",
      pipeline: [{ $project: { title: 1, price: 1, stock: 1, status: 1 } }],
    },
  },
  { $unwind: "$item" },
  {
    $addFields: {
      available: { $and: [{ $eq: ["$item.status", true] }, { $gt: ["$item.stock", 0] }] },
      dropped: { $lte: ["$item.price", { $multiply: ["$seenPrice", 1 - MIN_DROP] }] },
    },
  },
  {
    $match: {
      $expr: {
        $or: [
          { $and: ["$available", { $or: ["$dropped", { $not: ["$seenAvailable"] }] }] },
          { $and: [{ $not: ["$available"] }, "$seenAvailable"] },
        ],
      },
    },
  },
]);

let sweeping = false;

// Recorre los favoritos y manda un email por persona con las novedades. Devuelve cuántas
// personas recibieron el aviso. Si un email falla, no se toca la referencia: sale en la
// vuelta siguiente.
export const sweepFavoriteAlerts = async ({ now = new Date() } = {}) => {
  if (sweeping) return 0;
  sweeping = true;
  try {
    const rows = await changedFavorites();

    const goneOut = rows.filter((row) => !row.available).map((row) => row._id);
    if (goneOut.length) await Favorite.updateMany({ _id: mongoose.trusted({ $in: goneOut }) }, { $set: { seenAvailable: false } });

    const byUser = new Map();
    for (const row of rows.filter((item) => item.available)) {
      const key = String(row.user);
      byUser.set(key, [...(byUser.get(key) ?? []), row]);
    }
    if (!byUser.size) return 0;

    const users = await User.find({ _id: mongoose.trusted({ $in: [...byUser.keys()] }) })
      .select("first_name last_name email emailVerified favoritesNotifiedAt")
      .lean();
    const gap = ALERT_GAP_HOURS * 60 * 60 * 1000;
    const base = appUrl();
    let notified = 0;

    for (const user of users) {
      // Sin el email confirmado no se le escribe; las novedades esperan a que lo confirme.
      if (!isEmailVerified(user)) continue;
      const last = user.favoritesNotifiedAt ?? null;
      if (last && now - new Date(last) < gap) continue;
      // Se reserva el envío antes de mandarlo: dos barridos a la vez no mandan dos emails.
      const claimed = await User.updateOne({ _id: user._id, favoritesNotifiedAt: last }, { $set: { favoritesNotifiedAt: now } });
      if (!claimed.modifiedCount) continue;

      const rowsOfUser = byUser.get(String(user._id));
      const changes = rowsOfUser.map((row) => ({
        productId: String(row.product),
        title: row.item.title,
        price: row.item.price,
        previousPrice: row.dropped ? row.seenPrice : null,
        backInStock: !row.seenAvailable,
      }));
      try {
        await mailer.send({
          to: user.email,
          name: `${user.first_name} ${user.last_name}`,
          ...favoritesEmail({ user, changes, base }),
        });
      } catch (error) {
        await User.updateOne({ _id: user._id }, { $set: { favoritesNotifiedAt: last } });
        console.error(`No se pudo enviar el aviso de favoritos a ${user.email}: ${error.message}`);
        continue;
      }
      await Favorite.bulkWrite(rowsOfUser.map((row) => ({
        updateOne: { filter: { _id: row._id }, update: { $set: { seenPrice: row.item.price, seenAvailable: true } } },
      })));
      notified += 1;
    }
    return notified;
  } finally {
    sweeping = false;
  }
};
