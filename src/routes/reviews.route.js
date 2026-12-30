import express from "express";
import { requireAdmin, requireAuth } from "../middlewares/auth.middleware.js";
import { ReviewError, deleteReview, publicReviews, saveReview, setReviewHidden } from "../services/reviews.service.js";
import { serverError } from "../utils/errorResponses.js";

// Reseñas de un producto: /api/products/:pid/reviews. mergeParams trae el :pid de la ruta de productos.
const reviewsRouter = express.Router({ mergeParams: true });

const fail = (res, error, fallback) => {
  if (error instanceof ReviewError) {
    return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
  }
  return serverError(res, error, fallback);
};

// Pública y por páginas: ?page=2.
reviewsRouter.get("/", async (req, res) => {
  try {
    return res.json({ status: "success", payload: await publicReviews({ productId: req.params.pid, page: req.query.page, viewerId: req.user?.id }) });
  } catch (error) {
    return fail(res, error, "No pudimos leer las reseñas. Probá de nuevo");
  }
});

// Crea o reemplaza la reseña propia: { rating: 1 a 5, comment }.
reviewsRouter.put("/", requireAuth, async (req, res) => {
  try {
    const { created, ...payload } = await saveReview({ user: req.user, productId: req.params.pid, body: req.body });
    return res.json({ status: "success", message: created ? "¡Gracias por tu reseña!" : "Actualizamos tu reseña", payload });
  } catch (error) {
    return fail(res, error, "No pudimos guardar tu reseña. Probá de nuevo");
  }
});

// Borra la propia.
reviewsRouter.delete("/", requireAuth, async (req, res) => {
  try {
    return res.json({ status: "success", message: "Borramos tu reseña", payload: await deleteReview({ user: req.user, productId: req.params.pid }) });
  } catch (error) {
    return fail(res, error, "No pudimos borrar tu reseña. Probá de nuevo");
  }
});

// Administrador: { hidden: true } la oculta y { hidden: false } la vuelve a mostrar.
reviewsRouter.patch("/:rid", requireAdmin, async (req, res) => {
  try {
    const payload = await setReviewHidden({ actor: req.user, productId: req.params.pid, reviewId: req.params.rid, hidden: req.body.hidden, ip: req.ip });
    return res.json({ status: "success", message: payload.hidden ? "Reseña oculta" : "La reseña se ve de nuevo", payload });
  } catch (error) {
    return fail(res, error, "No pudimos cambiar la reseña. Probá de nuevo");
  }
});

export default reviewsRouter;
