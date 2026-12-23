import express from "express";
import { findProductImage } from "../services/productImages.service.js";

// Sirve las fotos subidas desde el panel: /image/subidas/<id>.webp. Cada foto tiene un id
// propio y no cambia nunca (una foto nueva es otro id), así que el navegador la guarda un año
// y no la vuelve a pedir. Va antes de leer la sesión: una imagen no necesita saber quién la pide.
const productImagesRouter = express.Router();

productImagesRouter.get("/:file", async (req, res, next) => {
  try {
    const image = await findProductImage(req.params.file);
    if (!image) return res.status(404).type("text/plain").send("Imagen no encontrada");
    const etag = `"${image.sha256}"`;
    res.set({
      "Content-Type": image.contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
      ETag: etag,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    if (req.get("If-None-Match") === etag) return res.status(304).end();
    const body = Buffer.isBuffer(image.data) ? image.data : Buffer.from(image.data.buffer);
    return res.send(body);
  } catch (error) {
    return next(error);
  }
});

export default productImagesRouter;
