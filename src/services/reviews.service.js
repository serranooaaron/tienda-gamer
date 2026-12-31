// Reseñas de compradores: puntaje de 1 a 5 y un comentario opcional.
//
// Solo opina quien compró el producto y ya lo recibió. El promedio y la cantidad se guardan en el
// producto, así el catálogo los muestra sin consultar las reseñas de cada tarjeta.
import mongoose from "mongoose";
import AuditLog from "../models/auditLog.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import Review, { COMMENT_MAX } from "../models/review.model.js";
import { isStaff } from "../utils/roles.js";

export { COMMENT_MAX };
export const REVIEWS_PER_PAGE = 5;
const RATINGS = [5, 4, 3, 2, 1];

export class ReviewError extends Error {
  constructor(status, message, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const HIDDEN_MESSAGE = "La tienda ocultó tu reseña porque no cumple las normas: no se puede cambiar";

const findProduct = async (id) => {
  const product = mongoose.Types.ObjectId.isValid(id)
    ? await Product.findOne({ _id: id, status: true }).select("title ratingAvg ratingCount").lean()
    : null;
  if (!product) throw new ReviewError(404, "Ese producto no existe o ya no está a la venta");
  return product;
};

// ----- Quién puede opinar

// ¿Los productos de esta compra ya están en manos de quien la hizo? Las compras anteriores a los
// envíos no tienen cómo marcarse entregadas: alcanza con que estén pagadas.
const wasReceived = (order) =>
  order.status === "pagada" && !order.withdrawal?.code && (!order.shipping || order.shipping.status === "entregado");

// Por qué una persona puede o no opinar de un producto, y su reseña si ya la escribió.
export const reviewStatus = async ({ user, productId }) => {
  if (!user) return { can: false, reason: "sin-sesion", mine: null };
  if (isStaff(user.role)) return { can: false, reason: "tienda", mine: null };
  const mine = await Review.findOne({ product: productId, user: user.id }).lean();
  if (mine) return mine.hidden ? { can: false, reason: "oculta", mine } : { can: true, reason: null, mine };
  const orders = await Order.find({ user: user.id, status: "pagada", "items.product": productId })
    .select("status shipping.status withdrawal.code").lean();
  if (orders.some(wasReceived)) return { can: true, reason: null, mine: null };
  const onTheWay = orders.some((order) => !order.withdrawal?.code);
  return { can: false, reason: onTheWay ? "en-camino" : "sin-compra", mine: null };
};

const REASONS = {
  tienda: [403, "Las cuentas de la tienda no dejan reseñas"],
  oculta: [409, HIDDEN_MESSAGE],
  "en-camino": [403, "Vas a poder opinar cuando recibas tu compra"],
  "sin-compra": [403, "Solo opinan quienes compraron y recibieron este producto"],
};

// Líneas de una compra recibida cuyos productos siguen a la venta, y si quien compró ya opinó de
// cada uno. La usan el detalle de la compra y el email que invita a opinar.
export const reviewableItems = async (order) => {
  if (!wasReceived(order)) return [];
  const products = () => mongoose.trusted({ $in: order.items.map((item) => item.product) });
  const [onSale, reviews] = await Promise.all([
    Product.find({ _id: products(), status: true }).select("_id").lean(),
    Review.find({ user: order.user, product: products() }).select("product").lean(),
  ]);
  const published = new Set(onSale.map(({ _id }) => String(_id)));
  const reviewed = new Set(reviews.map((review) => String(review.product)));
  return order.items
    .filter((item) => published.has(String(item.product)))
    .map((item) => ({ product: item.product, title: item.title, quantity: item.quantity, reviewed: reviewed.has(String(item.product)) }));
};

// ----- Promedio

const summarize = async (productId) => {
  const [row] = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(String(productId)), hidden: false } },
    { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
  ]);
  return { ratingAvg: row ? Math.round(row.avg * 10) / 10 : 0, ratingCount: row?.count ?? 0 };
};

// Recalcula el promedio desde las reseñas y lo guarda en el producto. Si otra reseña cambió
// mientras se guardaba, vuelve a calcular: el último que escribe siempre revisa lo que dejó.
export const refreshRating = async (productId) => {
  let summary = await summarize(productId);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    // Una opinión no es un cambio del producto: su fecha de edición queda igual.
    await Product.updateOne({ _id: productId }, { $set: summary }, { timestamps: false });
    const now = await summarize(productId);
    if (now.ratingAvg === summary.ratingAvg && now.ratingCount === summary.ratingCount) break;
    summary = now;
  }
  return summary;
};

// ----- Lectura

// "Ana P.": nunca el apellido completo ni el email.
const authorName = (user) =>
  user?.first_name ? `${user.first_name} ${user.last_name ? `${user.last_name[0].toUpperCase()}.` : ""}`.trim() : "Cliente";

const toPublic = (review, viewerId) => ({
  _id: review._id,
  rating: review.rating,
  comment: review.comment,
  author: authorName(review.user),
  createdAt: review.createdAt,
  edited: review.updatedAt > review.createdAt,
  mine: Boolean(viewerId) && String(review.user?._id ?? review.user) === String(viewerId),
});

const pageNumber = (value, last) => {
  const page = typeof value === "string" ? Number.parseInt(value, 10) : 1;
  return Number.isInteger(page) && page > 0 ? Math.min(page, last) : 1;
};

// Una página de reseñas. withHidden: el administrador también ve las ocultas, para revisarlas.
export const listReviews = async ({ productId, page, viewerId = null, withHidden = false }) => {
  const filter = { product: productId, ...(withHidden ? {} : { hidden: false }) };
  const total = await Review.countDocuments(filter);
  const totalPages = Math.max(1, Math.ceil(total / REVIEWS_PER_PAGE));
  const current = pageNumber(page, totalPages);
  const reviews = await Review.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .skip((current - 1) * REVIEWS_PER_PAGE)
    .limit(REVIEWS_PER_PAGE)
    .populate("user", "first_name last_name")
    .lean();
  return {
    reviews: reviews.map((review) => ({ ...toPublic(review, viewerId), ...(withHidden ? { hidden: review.hidden } : {}) })),
    page: current,
    totalPages,
  };
};

export const publicReviews = async ({ productId, page, viewerId }) => {
  const product = await findProduct(productId);
  return {
    ...(await listReviews({ productId: product._id, page, viewerId })),
    ratingAvg: product.ratingAvg ?? 0,
    ratingCount: product.ratingCount ?? 0,
  };
};

// Cuántas reseñas hay de cada puntaje, de 5 a 1, con su parte del total para dibujar la barra.
export const ratingBreakdown = async (productId) => {
  const rows = await Review.aggregate([
    { $match: { product: new mongoose.Types.ObjectId(String(productId)), hidden: false } },
    { $group: { _id: "$rating", count: { $sum: 1 } } },
  ]);
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return RATINGS.map((rating) => {
    const count = counts.get(rating) ?? 0;
    return { rating, count, percent: total ? Math.round((count / total) * 100) : 0 };
  });
};

// ----- Escritura

const readReview = (body) => {
  const { rating, comment = "" } = body ?? {};
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new ReviewError(400, "Elegí de 1 a 5 estrellas", "rating");
  if (typeof comment !== "string") throw new ReviewError(400, "El comentario tiene que ser texto", "comment");
  // Sin espacios de más ni una columna de renglones vacíos.
  const text = comment.replace(/\r\n?/g, "\n").trim().replace(/\n{3,}/g, "\n\n");
  if (text.length > COMMENT_MAX) throw new ReviewError(400, `El comentario admite hasta ${COMMENT_MAX} caracteres`, "comment");
  return { rating, comment: text };
};

// Crea la reseña o reemplaza la que la persona ya tenía de ese producto.
export const saveReview = async ({ user, productId, body }) => {
  const product = await findProduct(productId);
  const data = readReview(body);
  const status = await reviewStatus({ user, productId: product._id });
  if (!status.can) throw new ReviewError(...REASONS[status.reason]);

  // hidden: false en el filtro: si el administrador la oculta en el medio, no la encuentra, intenta
  // crear otra y choca con el índice único. Lo mismo pasa con dos envíos a la vez, y ahí el
  // segundo intento ya encuentra la primera.
  const save = () => Review.findOneAndUpdate(
    { product: product._id, user: user.id, hidden: false },
    { $set: data },
    { returnDocument: "after", upsert: true, runValidators: true, setDefaultsOnInsert: true },
  ).populate("user", "first_name last_name").lean();
  const orHidden = (error) => {
    if (error?.code === 11000) throw new ReviewError(409, HIDDEN_MESSAGE);
    throw error;
  };
  const review = await save().catch((error) => (error?.code === 11000 ? save().catch(orHidden) : orHidden(error)));
  return { created: !status.mine, review: toPublic(review, user.id), ...(await refreshRating(product._id)) };
};

export const deleteReview = async ({ user, productId }) => {
  const product = await findProduct(productId);
  const own = { product: product._id, user: user.id };
  if (!(await Review.findOneAndDelete({ ...own, hidden: false }).lean())) {
    if (await Review.exists(own)) throw new ReviewError(409, HIDDEN_MESSAGE);
    throw new ReviewError(404, "No tenés una reseña de este producto");
  }
  return refreshRating(product._id);
};

export const removeReviewsOfProduct = (productId) => Review.deleteMany({ product: productId });

// ----- Moderación

// Oculta una reseña o la vuelve a mostrar. Repetirlo no cambia nada ni suma otra entrada al registro.
export const setReviewHidden = async ({ actor, productId, reviewId, hidden, ip }) => {
  if (typeof hidden !== "boolean") throw new ReviewError(400, "Indicá si la reseña queda oculta (true o false)");
  const product = await findProduct(productId);
  const id = mongoose.Types.ObjectId.isValid(reviewId) ? reviewId : null;
  const changed = id && await Review.findOneAndUpdate(
    { _id: id, product: product._id, hidden: !hidden },
    { $set: { hidden } },
    { returnDocument: "after", timestamps: false },
  ).lean();
  if (!changed && !(id && await Review.exists({ _id: id, product: product._id }))) throw new ReviewError(404, "Esa reseña no existe");
  if (changed) {
    await AuditLog.create({
      action: hidden ? "resena.ocultada" : "resena.restaurada",
      actor: actor.id,
      actorEmail: actor.email,
      target: { kind: "resena", id: changed._id, label: product.title },
      // El texto queda en el registro: si después cambia, se sabe qué se ocultó.
      before: `${changed.rating}★ ${changed.comment}`.trim().slice(0, 200),
      after: hidden ? "oculta" : "visible",
      ip: ip ? String(ip).slice(0, 64) : null,
    }).catch((error) => console.error(`No se pudo registrar la moderación de una reseña: ${error.message}`));
  }
  return { hidden, ...(await refreshRating(product._id)) };
};
