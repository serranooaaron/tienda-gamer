import mongoose from "mongoose";
import crypto from "node:crypto";
import Cart from "../models/cart.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { getShippingSettings } from "./settings.service.js";
import { ShippingInputError, readShippingInput, shippingCost } from "../utils/shipping.js";

export class CheckoutError extends Error {
  // field: el campo del formulario de envío que hay que corregir, si el error es de uno.
  constructor(status, message, field = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

const newOrderCode = () => `TG-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

const releaseStock = (reserved) =>
  Promise.all(reserved.map(({ product, quantity }) => Product.updateOne({ _id: product }, { $inc: { stock: quantity } })));

const restoreCart = (cartId, products) =>
  Cart.updateOne({ _id: cartId }, { $push: { products: { $each: products } } });

// Lee la forma de entrega pedida y comprueba que la tienda la ofrezca. Va antes de tocar el
// carrito: un dato mal cargado no reserva stock.
const readShipping = async (body) => {
  let input;
  try {
    input = readShippingInput(body);
  } catch (error) {
    if (error instanceof ShippingInputError) throw new CheckoutError(400, error.message, error.field);
    throw error;
  }
  const settings = await getShippingSettings();
  if (!settings.methods[input.method.id]?.enabled) throw new CheckoutError(400, `${input.method.label} no está disponible. Elegí otra forma de entrega`, "method");
  return { input, settings };
};

// Convierte el carrito en una orden. Sin transacciones: cada paso es atómico y, si algo
// falla, se deshace lo hecho. Precio, envío y total salen siempre de la base, nunca del cliente.
export const createOrderFromCart = async ({ userId, cartId, body }) => {
  const shipping = await readShipping(body);

  // Tomar el carrito vaciándolo en una sola operación: de dos pedidos simultáneos, gana uno.
  const claimed = cartId
    ? await Cart.findOneAndUpdate(
        { _id: cartId, "products.0": mongoose.trusted({ $exists: true }) },
        { $set: { products: [] } },
        { returnDocument: "before" },
      ).lean()
    : null;
  if (!claimed) throw new CheckoutError(400, "Tu carrito está vacío");

  const reserved = [];
  try {
    const products = await Product.find({ _id: mongoose.trusted({ $in: claimed.products.map((item) => item.product) }) }).lean();
    const byId = new Map(products.map((product) => [product._id.toString(), product]));
    const items = [];

    for (const { product: id, quantity } of claimed.products) {
      const product = byId.get(id.toString());
      if (!product?.status) {
        throw new CheckoutError(409, product ? `${product.title} ya no está a la venta` : "Un producto de tu carrito ya no está a la venta");
      }

      // La condición va en la misma operación que el descuento: el stock nunca queda negativo,
      // aunque dos personas compren la última unidad al mismo tiempo.
      const { modifiedCount } = await Product.updateOne(
        { _id: id, status: true, stock: mongoose.trusted({ $gte: quantity }) },
        { $inc: { stock: -quantity } },
      );
      if (!modifiedCount) throw new CheckoutError(409, `No hay stock suficiente de ${product.title}`);

      reserved.push({ product: id, quantity });
      items.push({ product: id, title: product.title, thumbnail: product.thumbnail, price: product.price, quantity });
    }

    const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const { input, settings } = shipping;
    const cost = shippingCost(input.method, input.zone, subtotal, settings);
    if (cost === null) throw new CheckoutError(400, `${input.method.label} no está disponible para esa zona`, "method");

    return await Order.create({
      code: newOrderCode(),
      user: userId,
      items,
      subtotal,
      total: subtotal + cost,
      shipping: {
        method: input.method.id,
        label: input.method.label,
        carrier: input.method.carrier,
        zone: input.zone,
        cost,
        contact: input.contact,
        address: input.address,
        notes: input.notes,
      },
    });
  } catch (error) {
    await Promise.all([releaseStock(reserved), restoreCart(cartId, claimed.products)]);
    throw error;
  }
};
