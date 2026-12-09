// Email de compra confirmada: sale una sola vez, cuando la orden pasa a "pagada".
// El detalle sale de la orden guardada (productos, precios y total de la compra), nunca de lo
// que informe la URL ni del catálogo actual.
import User from "../models/user.model.js";
import { appUrl, escapeHtml, mailer } from "./mailer.js";
import { methodLabel } from "./paymentMethods.js";

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

export const sendOrderPaidEmail = async (order) => {
  const user = await User.findById(order.user).select("first_name last_name email").lean();
  if (!user) return false;
  const base = appUrl();
  const link = base ? `${base}/orders/${order._id}` : null;
  const method = methodLabel(order.payment?.method);
  const lines = order.items.map((item) => ({
    text: `${item.quantity} × ${item.title}: ${money.format(item.price * item.quantity)}`,
    html: `<tr><td style="padding:4px 12px 4px 0">${item.quantity} × ${escapeHtml(item.title)}</td><td style="padding:4px 0;text-align:right">${money.format(item.price * item.quantity)}</td></tr>`,
  }));
  const paidWith = method ? `Pagaste con ${method}${order.payment?.id ? ` (pago N.º ${order.payment.id})` : ""}.` : "";
  const greeting = `Hola, ${user.first_name}:`;

  await mailer.send({
    to: user.email,
    name: `${user.first_name} ${user.last_name}`,
    subject: `Compra ${order.code} confirmada · Tienda Gamer`,
    text: [
      greeting,
      "",
      `Mercado Pago aprobó el pago de tu compra ${order.code} del ${dateTime.format(new Date(order.createdAt))}.`,
      "",
      ...lines.map((line) => line.text),
      `Total: ${money.format(order.total)}`,
      paidWith,
      "",
      "El envío se coordina después de la compra.",
      link ? `Ver la compra: ${link}` : "",
      "",
      "Tienda de demostración: el pago es de prueba y no se cobra dinero real.",
    ].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>`
      + `<p>Mercado Pago aprobó el pago de tu compra <strong>${escapeHtml(order.code)}</strong> del ${dateTime.format(new Date(order.createdAt))}.</p>`
      + `<table style="border-collapse:collapse">${lines.map((line) => line.html).join("")}`
      + `<tr><td style="padding:8px 12px 0 0"><strong>Total</strong></td><td style="padding:8px 0 0;text-align:right"><strong>${money.format(order.total)}</strong></td></tr></table>`
      + (paidWith ? `<p>${escapeHtml(paidWith)}</p>` : "")
      + "<p>El envío se coordina después de la compra.</p>"
      + (link ? `<p><a href="${escapeHtml(link)}">Ver la compra</a></p>` : "")
      + "<p><small>Tienda de demostración: el pago es de prueba y no se cobra dinero real.</small></p>",
  });
  return true;
};

// Constancia del botón de arrepentimiento: el número de trámite y qué pasa con la compra.
export const sendWithdrawalEmail = async (order, { code, cancelled }) => {
  const user = await User.findById(order.user).select("first_name last_name email").lean();
  if (!user) return false;
  const base = appUrl();
  const link = base ? `${base}/orders/${order._id}` : null;
  const greeting = `Hola, ${user.first_name}:`;
  const outcome = cancelled
    ? "Como la compra todavía no estaba pagada, la cancelamos y los productos volvieron al stock. No tenés que hacer nada más."
    : "Vamos a gestionar el reintegro del pago por Mercado Pago y a escribirte con los pasos para devolver el producto. La devolución no tiene costo para vos.";

  await mailer.send({
    to: user.email,
    name: `${user.first_name} ${user.last_name}`,
    subject: `Arrepentimiento de la compra ${order.code} · trámite ${code}`,
    text: [
      greeting,
      "",
      `Recibimos tu pedido de arrepentimiento de la compra ${order.code} del ${dateTime.format(new Date(order.createdAt))}.`,
      `Número de trámite: ${code}`,
      "",
      outcome,
      link ? `Ver la compra: ${link}` : "",
      "",
      "Tienda de demostración: el pago es de prueba y no se cobra dinero real.",
    ].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>`
      + `<p>Recibimos tu pedido de arrepentimiento de la compra <strong>${escapeHtml(order.code)}</strong> del ${dateTime.format(new Date(order.createdAt))}.</p>`
      + `<p>Número de trámite: <strong>${escapeHtml(code)}</strong></p>`
      + `<p>${escapeHtml(outcome)}</p>`
      + (link ? `<p><a href="${escapeHtml(link)}">Ver la compra</a></p>` : "")
      + "<p><small>Tienda de demostración: el pago es de prueba y no se cobra dinero real.</small></p>",
  });
  return true;
};
