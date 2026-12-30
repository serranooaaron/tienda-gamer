import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { FavoriteError, addFavorite, listFavorites, removeFavorite, setNotify } from "../services/favorites.service.js";
import { serverError } from "../utils/errorResponses.js";

// Favoritos de quien tiene la sesión iniciada. Cada persona solo ve y toca los suyos.
const favoritesRouter = express.Router();
favoritesRouter.use(requireAuth);

const fail = (res, error, fallback) => {
  if (error instanceof FavoriteError) return res.status(error.status).json({ status: "error", message: error.message });
  return serverError(res, error, fallback);
};

favoritesRouter.get("/", async (req, res) => {
  try {
    const favorites = await listFavorites(req.user.id);
    return res.json({
      status: "success",
      payload: favorites.map((item) => ({
        product: { _id: item.product._id, title: item.product.title, price: item.product.price, stock: item.product.stock },
        notify: item.notify,
        savedPrice: item.savedPrice,
        available: item.available,
        savedAt: item.savedAt,
      })),
    });
  } catch (error) {
    return fail(res, error, "No pudimos leer tus favoritos. Probá de nuevo");
  }
});

// Guarda un producto: 201 si es nuevo, 200 si ya estaba.
favoritesRouter.post("/:pid", async (req, res) => {
  try {
    const { created } = await addFavorite({ userId: req.user.id, productId: req.params.pid });
    return res.status(created ? 201 : 200).json({ status: "success", message: "Guardado en tus favoritos", payload: { favorite: true } });
  } catch (error) {
    return fail(res, error, "No pudimos guardarlo en tus favoritos. Probá de nuevo");
  }
});

// Quita un producto. Si no estaba, responde igual: el resultado es el mismo.
favoritesRouter.delete("/:pid", async (req, res) => {
  try {
    await removeFavorite({ userId: req.user.id, productId: req.params.pid });
    return res.json({ status: "success", message: "Lo quitamos de tus favoritos", payload: { favorite: false } });
  } catch (error) {
    return fail(res, error, "No pudimos quitarlo de tus favoritos. Probá de nuevo");
  }
});

// Avisos por email de un favorito: { notify: true } o { notify: false }.
favoritesRouter.patch("/:pid", async (req, res) => {
  try {
    const { notify } = await setNotify({ userId: req.user.id, productId: req.params.pid, notify: req.body?.notify });
    return res.json({
      status: "success",
      message: notify ? "Te avisamos si baja de precio o vuelve el stock" : "Listo, no te avisamos de este producto",
      payload: { notify },
    });
  } catch (error) {
    return fail(res, error, "No pudimos cambiar los avisos. Probá de nuevo");
  }
});

export default favoritesRouter;
