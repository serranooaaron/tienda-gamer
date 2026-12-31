import mongoose from "mongoose";
import crypto from "node:crypto";
import Cart from "../models/cart.model.js";
import Order from "../models/order.model.js";
import Product from "../models/product.model.js";
import { getShippingSettings } from "./settings.service.js";
import { getBankSettings } from "./bank.service.js";
import { newTransfer } from "./transfer.service.js";
import User from "../models/user.model.js";
import { appUrl, mailer } from "../utils/mailer.js";
import { transferInstructionsEmail } from "../utils/transferEmails.js";
import { ShippingInputError, readShippingInput, shippingCost } from "../utils/shipping.js";
import { saveOrderAddress } from "./addresses.service.js";
import { CouponError, attachRedemption, redeemCoupon, releaseRedemption } from "./coupons.service.js";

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

const sendTransferInstructions = async (order) => {
  const user = await User.findById(order.user).select("first_name last_name email").lean();
  if (!user) return;
  await mailer.send({ to: user.email, name: `${user.first_name} ${user.last_name}`, ...transferInstructionsEmail({ order, user, base: appUrl() }) });
};

// "Guardar esta dirección": la compra ya está hecha, así que una falla acá no la deshace.
const keepAddress = async (userId, input, code) => {
  try {
    await saveOrderAddress(userId, input);
  } catch (error) {
    console.error(`No se pudo guardar la dirección de ${code}: ${error.message}`);
  }
};

// Cómo va a pagar: Mercado Pago (lo de siempre) o transferencia, si la tienda la ofrece.
// Va antes de tocar el carrito, como el envío.
const readPayment = async (body) => {
  const method = body?.paymentMethod ?? "mercadopago";
  if (method === "mercadopago") return { provider: "mercadopago", transfer: null };
  if (method !== "transferencia") throw new CheckoutError(400, "Elegí cómo pagar: Mercado Pago o transferencia", "paymentMethod");
  const bank = await getBankSettings();
  if (!bank.enabled) throw new CheckoutError(400, "La transferencia no está disponible ahora. Elegí Mercado Pago", "paymentMethod");
  return { provider: "transferencia", transfer: newTransfer(bank.account) };
};

// Convierte el carrito en una orden. Sin transacciones: cada paso es atómico y, si algo
// falla, se deshace lo hecho. Precio, envío y total salen siempre de la base, nunca del cliente.
export const createOrderFromCart = async ({ userId, cartId, body }) => {
  const shipping = await readShipping(body);
  const payment = await readPayment(body);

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
  let redemption = null;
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
    // El envío gratis se mide con los productos antes del cupón: es lo que el comprador vio al elegir.
    const cost = shippingCost(input.method, input.zone, subtotal, settings);
    if (cost === null) throw new CheckoutError(400, `${input.method.label} no está disponible para esa zona`, "method");

    // Cupón: se valida y se reserva su uso con los precios de la base, al final, cuando ya no
    // queda nada por rechazar antes de crear la orden.
    if (body?.coupon !== undefined && body?.coupon !== null && body?.coupon !== "") {
      try {
        redemption = await redeemCoupon({ code: body.coupon, userId, subtotal });
      } catch (error) {
        if (error instanceof CouponError) throw new CheckoutError(error.status, error.message, "coupon");
        throw error;
      }
    }
    const discount = redemption?.discount ?? null;

    const order = await Order.create({
      code: newOrderCode(),
      user: userId,
      items,
      subtotal,
      discount,
      total: subtotal - (discount?.amount ?? 0) + cost,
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
      payment: { provider: payment.provider },
      transfer: payment.transfer,
    });
    if (redemption) await attachRedemption(redemption.redemptionId, order._id);
    // Con transferencia, los datos de la cuenta llegan también por email. Si falla, están en la compra.
    if (payment.transfer) sendTransferInstructions(order.toObject()).catch((error) => console.error(`No se pudieron enviar los datos para transferir de ${order.code}: ${error.message}`));
    if (body?.saveAddress === true && input.method.kind === "domicilio") await keepAddress(userId, input, order.code);
    return order;
  } catch (error) {
    await Promise.all([
      releaseStock(reserved),
      restoreCart(cartId, claimed.products),
      ...(redemption ? [releaseRedemption(redemption.redemptionId, redemption.discount.coupon)] : []),
    ]);
    throw error;
  }
};
