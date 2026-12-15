// Fotos de productos guardadas en la base: guardar, listar para el panel, servir y borrar.
import crypto from "node:crypto";
import mongoose from "mongoose";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import ProductImage from "../models/productImage.model.js";
import { EXTENSIONS, imageInfo } from "../utils/imageInfo.js";
import { IMAGE_RULES, sizeProblem } from "../../public/js/imageRules.js";

export const IMAGES_URL = "/image/subidas";
const PANEL_LIMIT = 100;

export class ProductImageError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const imageUrl = (image) => `${IMAGES_URL}/${image._id}.${EXTENSIONS[image.contentType]}`;

// Guarda una foto ya achicada por el panel. La misma foto dos veces devuelve la que ya estaba.
export const saveProductImage = async ({ buffer, actor, sourceUrl = null }) => {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new ProductImageError(400, "Elegí una imagen para subir");
  if (buffer.length > IMAGE_RULES.maxStoredBytes) throw new ProductImageError(400, "La imagen achicada no puede superar 1 MB");
  const info = imageInfo(buffer);
  if (!info) throw new ProductImageError(400, `El archivo no es una imagen ${IMAGE_RULES.acceptedLabel} válida`);
  const problem = sizeProblem(info.width, info.height);
  if (problem) throw new ProductImageError(400, problem);
  if (Math.max(info.width, info.height) > IMAGE_RULES.maxStoredSide) {
    throw new ProductImageError(400, `La imagen tiene que llegar achicada (hasta ${IMAGE_RULES.maxStoredSide} px de lado)`);
  }

  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  const existing = await ProductImage.findOne({ sha256 }).select("-data").lean();
  if (existing) return { image: existing, url: imageUrl(existing), created: false };
  try {
    const image = await ProductImage.create({
      contentType: info.contentType,
      data: buffer,
      size: buffer.length,
      width: info.width,
      height: info.height,
      sha256,
      source: { kind: sourceUrl ? "link" : "archivo", url: sourceUrl },
      uploadedByEmail: actor.email,
    });
    return { image, url: imageUrl(image), created: true };
  } catch (error) {
    // Dos subidas iguales a la vez: gana una y la otra devuelve esa.
    if (error?.code === 11000) {
      const winner = await ProductImage.findOne({ sha256 }).select("-data").lean();
      return { image: winner, url: imageUrl(winner), created: false };
    }
    throw error;
  }
};

// Para el selector del panel: las más nuevas primero, sin el archivo.
export const listProductImages = async () => {
  const images = await ProductImage.find().select("-data").sort({ createdAt: -1 }).limit(PANEL_LIMIT).lean();
  return images.map((image) => ({ ...image, url: imageUrl(image) }));
};

// La foto para servirla, o null. El id llega con la extensión: "6760….webp".
export const findProductImage = async (file) => {
  const match = /^([a-f0-9]{24})\.(webp|jpg|png)$/.exec(String(file ?? ""));
  if (!match) return null;
  const image = await ProductImage.findById(match[1]).lean();
  if (!image || EXTENSIONS[image.contentType] !== match[2]) return null;
  return image;
};

// Borra una foto que no usa ningún producto ni ninguna compra (las compras guardan la foto que
// tenía el producto al comprarse).
export const deleteProductImage = async (id) => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new ProductImageError(404, "Esa imagen no existe");
  const image = await ProductImage.findById(id).select("-data").lean();
  if (!image) throw new ProductImageError(404, "Esa imagen no existe");
  const url = imageUrl(image);
  const [product, order] = await Promise.all([
    Product.findOne({ thumbnail: url }).select("title").lean(),
    Order.exists({ "items.thumbnail": url }),
  ]);
  if (product) throw new ProductImageError(409, `La usa "${product.title}": cambiale la foto antes de borrarla`);
  if (order) throw new ProductImageError(409, "Aparece en compras ya hechas: se queda para que se sigan viendo bien");
  await ProductImage.deleteOne({ _id: image._id });
  return url;
};
