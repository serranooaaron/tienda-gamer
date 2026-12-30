import express from "express";
import mongoose from "mongoose";
import Product from "../models/product.model.js";
import { requireAdmin } from "../middlewares/auth.middleware.js";
import { escapeRegex } from "../utils/regex.js";
import { receiveProductImage } from "../utils/uploader.js";
import { ProductImageError, deleteProductImage, saveProductImage } from "../services/productImages.service.js";
import { RemoteImageError, fetchRemoteImage, readImageUrl } from "../utils/remoteImage.js";
import { sizeProblem } from "../../public/js/imageRules.js";
import { ProductInputError, applyCatalogRules, pickProductFields } from "../utils/productInput.js";
import { applyImport, planImport, previewOf } from "../services/catalogImport.js";
import { priceChangeUpdate, priceEntry } from "../utils/priceHistory.js";
import { suggest } from "../services/search.service.js";
import { removeFavoritesOfProduct } from "../services/favorites.service.js";
import { removeReviewsOfProduct } from "../services/reviews.service.js";
import reviewsRouter from "./reviews.route.js";
import { serverError } from "../utils/errorResponses.js";

const productsRouter = express.Router();

// Reseñas de compradores de un producto.
productsRouter.use("/:pid/reviews", reviewsRouter);

// Traduce errores de Mongoose a respuestas claras en lugar de un 500 generico.
const productErrorResponse = (res, error, fallbackMessage) => {
  if (error instanceof ProductInputError) {
    return res.status(400).json({ status: "error", message: error.message });
  }
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ status: "error", message: "Datos del producto invalidos" });
  }
  if (error.code === 11000) {
    return res.status(409).json({ status: "error", message: "Ya existe un producto con ese titulo o codigo" });
  }
  return serverError(res, error, fallbackMessage);
};

// Un solo producto destacado a la vez: al elegir uno nuevo se desmarca el anterior.
const keepOnlyFeatured = (productId) =>
  Product.updateMany({ _id: mongoose.trusted({ $ne: productId }), featured: true }, { $set: { featured: false } });

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return fallback;
  return parsed;
};

const buildProductsFilter = (queryValue) => {
  if (!queryValue) return {};

  const normalized = String(queryValue).trim().toLowerCase();

  // Permite usar query=true/false para filtrar por disponibilidad.
  if (normalized === "true" || normalized === "false") {
    return { status: normalized === "true" };
  }

  // Fallback flexible: categoria exacta o coincidencia parcial en texto.
  // El texto se escapa para que no se interprete como expresion regular (evita ReDoS).
  const pattern = escapeRegex(normalized);
  return {
    $or: [
      { category: normalized },
      { title: mongoose.trusted({ $regex: pattern, $options: "i" }) },
      { description: mongoose.trusted({ $regex: pattern, $options: "i" }) },
    ],
  };
};

const buildPageLink = (baseUrl, currentQuery, page) => {
  if (!page) return null;

  // Reutiliza los filtros actuales y solo reemplaza la pagina destino.
  const params = new URLSearchParams(currentQuery);
  params.set("page", String(page));
  return `${baseUrl}?${params.toString()}`;
};

// Fotos de productos, solo el administrador.
const imageFailure = (res, error, fallback) => {
  if (error instanceof ProductImageError || error instanceof RemoteImageError) {
    return res.status(error.status).json({ status: "error", message: error.message });
  }
  return serverError(res, error, fallback);
};

// Guarda una foto (ya achicada por el panel) y devuelve su dirección pública. Si vino de un
// link, el campo "sourceUrl" lo deja anotado.
productsRouter.post("/images", requireAdmin, receiveProductImage, async (req, res) => {
  try {
    const sourceUrl = req.body?.sourceUrl ? readImageUrl(req.body.sourceUrl).toString() : null;
    const { image, url, created } = await saveProductImage({ buffer: req.file.buffer, actor: req.user, sourceUrl });
    res.status(created ? 201 : 200).json({
      status: "success",
      payload: { url, width: image.width, height: image.height, size: image.size, created },
    });
  } catch (error) {
    imageFailure(res, error, "No fue posible guardar la imagen");
  }
});

// Trae una imagen de otro sitio y se la devuelve al panel, que la achica y la sube como
// cualquier otra. La descarga la hace el servidor (el navegador no puede leer imágenes de otros
// sitios) con los controles de utils/remoteImage.js.
productsRouter.post("/images/fetch", requireAdmin, async (req, res) => {
  try {
    const image = await fetchRemoteImage(req.body?.url);
    const problem = sizeProblem(image.width, image.height);
    if (problem) return res.status(422).json({ status: "error", message: problem });
    res.set({
      "Content-Type": image.contentType,
      "Cache-Control": "no-store",
      "X-Image-Source": image.url,
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    return res.send(image.buffer);
  } catch (error) {
    return imageFailure(res, error, "No pudimos traer la imagen de ese link");
  }
});

// Borra una foto subida que no use ningún producto ni ninguna compra.
productsRouter.delete("/images/:iid", requireAdmin, async (req, res) => {
  try {
    const url = await deleteProductImage(req.params.iid);
    res.json({ status: "success", message: "Imagen borrada", payload: { url } });
  } catch (error) {
    imageFailure(res, error, "No pudimos borrar la imagen");
  }
});

// Importar productos desde un JSON: { products: [ ... ] }.
// "preview" no guarda nada; la confirmación guarda solo si ninguna fila tiene errores.
productsRouter.post("/import/preview", requireAdmin, async (req, res) => {
  try {
    res.json({ status: "success", payload: previewOf(await planImport(req.body?.products)) });
  } catch (error) {
    productErrorResponse(res, error, "No es posible revisar el archivo");
  }
});

productsRouter.post("/import", requireAdmin, async (req, res) => {
  try {
    res.status(201).json({ status: "success", payload: await applyImport(req.body?.products) });
  } catch (error) {
    productErrorResponse(res, error, "No es posible importar el archivo");
  }
});

productsRouter.post("/", requireAdmin, async (req, res) => {
  try {
    const data = applyCatalogRules(pickProductFields(req.body));
    // El historial lo arma el servidor: el precio inicial rige desde hoy.
    const product = await Product.create({ ...data, priceHistory: data.price === undefined ? undefined : [priceEntry(data.price)] });
    if (product.featured) await keepOnlyFeatured(product._id);
    res.status(201).json({ status: "success", payload: product });
  } catch (error) {
    productErrorResponse(res, error, "Error al agregar un producto");
  }
});

productsRouter.get("/", async (req, res) => {
  try {
    const limit = parsePositiveInt(req.query.limit, 10);
    const page = parsePositiveInt(req.query.page, 1);
    const sortParam = req.query.sort
      ? String(req.query.sort).toLowerCase()
      : null;
    const queryParam = req.query.query;

    const filter = buildProductsFilter(queryParam);
    const options = {
      limit,
      page,
      // Las vistas son un dato del negocio: se ven en el panel, no en la API pública.
      select: "-__v -createdAt -updatedAt -views",
    };

    // El ordenamiento es opcional; si no llega sort se conserva el orden natural.
    if (sortParam === "asc" || sortParam === "desc") {
      options.sort = { price: sortParam === "asc" ? 1 : -1 };
    }

    const data = await Product.paginate(filter, options);

    // Se adapta la respuesta del plugin paginate al contrato pedido por la entrega.
    const payload = data.docs;
    const response = {
      status: "success",
      payload,
      totalPages: data.totalPages,
      prevPage: data.prevPage,
      nextPage: data.nextPage,
      page: data.page,
      hasPrevPage: data.hasPrevPage,
      hasNextPage: data.hasNextPage,
      prevLink: data.hasPrevPage
        ? buildPageLink(
            req.baseUrl || "/api/products",
            req.query,
            data.prevPage,
          )
        : null,
      nextLink: data.hasNextPage
        ? buildPageLink(
            req.baseUrl || "/api/products",
            req.query,
            data.nextPage,
          )
        : null,
    };

    res.status(200).json(response);
  } catch (error) {
    serverError(res, error, "Error al listar los productos");
  }
});

// Sugerencias del buscador: hasta 6 productos y algunas categorías y marcas que coinciden con lo
// escrito. Va antes de /:pid para que "suggest" no se lea como un id.
productsRouter.get("/suggest", async (req, res) => {
  try {
    const payload = await suggest(req.query.q);
    // Lo mismo para todos los visitantes: el navegador puede reusarlo un minuto.
    res.set("Cache-Control", "public, max-age=60");
    return res.json({ status: "success", payload });
  } catch (error) {
    return serverError(res, error, "No pudimos buscar sugerencias");
  }
});

// Stock de un producto publicado, para que el detalle lo actualice solo mientras está abierto.
// Respuesta mínima y sin caché: es lo único que la página necesita saber.
productsRouter.get("/:pid/stock", async (req, res) => {
  try {
    const { pid } = req.params;
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return res.status(400).json({ status: "error", message: "Id de producto invalido" });
    }
    const product = await Product.findOne({ _id: pid, status: true }).select("stock").lean();
    if (!product) return res.status(404).json({ status: "error", message: "Producto no encontrado" });
    res.set("Cache-Control", "no-store");
    return res.json({ status: "success", payload: { stock: product.stock } });
  } catch (error) {
    return serverError(res, error, "Error al consultar el stock");
  }
});

productsRouter.get("/:pid", async (req, res) => {
  try {
    const pid = req.params.pid;
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return res
        .status(400)
        .json({ status: "error", message: "Id de producto invalido" });
    }

    const product = await Product.findById(pid).select("-views");
    if (!product)
      return res
        .status(404)
        .json({ status: "error", message: "Producto no encontrado" });

    res.status(200).json({ status: "success", payload: product });
  } catch (error) {
    serverError(res, error, "Error al traer un producto por su id");
  }
});

productsRouter.put("/:pid", requireAdmin, async (req, res) => {
  try {
    const pid = req.params.pid;
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return res
        .status(400)
        .json({ status: "error", message: "Id de producto invalido" });
    }

    const updateData = pickProductFields(req.body);
    if (!Object.keys(updateData).length) {
      return res.status(400).json({ status: "error", message: "No hay datos para actualizar" });
    }
    const current = await Product.findById(pid).select("category subcategory brand specs price priceHistory createdAt updatedAt").lean();
    if (!current) return res.status(404).json({ status: "error", message: "Producto no encontrado" });
    applyCatalogRules(updateData, current);

    // Si cambia el precio, queda registrado con la fecha de hoy.
    const priceChange = priceChangeUpdate(current, updateData.price);
    const updatedProduct = await Product.findByIdAndUpdate(pid, { $set: updateData, ...priceChange }, {
      returnDocument: "after",
      runValidators: true,
    });
    if (!updatedProduct)
      return res
        .status(404)
        .json({ status: "error", message: "Producto no encontrado" });
    if (updateData.featured === true) await keepOnlyFeatured(updatedProduct._id);

    res.status(200).json({ status: "success", payload: updatedProduct });
  } catch (error) {
    productErrorResponse(res, error, "Error al actualizar el producto");
  }
});

productsRouter.delete("/:pid", requireAdmin, async (req, res) => {
  try {
    const pid = req.params.pid;

    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return res
        .status(400)
        .json({ status: "error", message: "Id de producto invalido" });
    }

    const deletedProduct = await Product.findByIdAndDelete(pid);
    if (!deletedProduct)
      return res
        .status(404)
        .json({ status: "error", message: "Producto no encontrado" });
    // Sus favoritos y sus reseñas ya no apuntan a nada: se borran con el producto.
    await Promise.all([removeFavoritesOfProduct(deletedProduct._id), removeReviewsOfProduct(deletedProduct._id)]);

    res.status(204).send({});
  } catch (error) {
    serverError(res, error, "Error al borrar el producto");
  }
});

export default productsRouter;
