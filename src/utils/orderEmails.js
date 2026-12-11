// Email de compra confirmada: sale una sola vez, cuando la orden pasa a "pagada".
// El detalle sale de la orden guardada (productos, precios y total de la compra), nunca de lo
// que informe la URL ni del catálogo actual.
import User from "../models/user.model.js";
import { appUrl, escapeHtml, mailer } from "./mailer.js";
import { methodLabel } from "./paymentMethods.js";
import { CARRIERS, formatAddress } from "./shipping.js";
import { getShippingSettings } from "../services/settings.service.js";

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" });

// Línea del envío en el detalle: "Envío (Andreani a domicilio)" y "$ 8.900", o "Retiro en el local" y "sin costo".
const shippingLine = (shipping) => (shipping.method === "retiro-local"
  ? { label: "Retiro en el local", value: "sin costo" }
  : { label: `Envío (${shipping.label})`, value: shipping.cost ? money.format(shipping.cost) : "gratis" });

// Qué sigue con la entrega, para el email de compra confirmada.
const deliveryLine = async (order) => {
  const shipping = order.shipping;
  if (!shipping) return "El envío se coordina después de la compra.";
  if (shipping.method === "retiro-local") return "Te avisamos por email cuando la compra esté lista para retirar en el local.";
  const where = shipping.method === "correo-sucursal"
    ? `a la sucursal de Correo Argentino más cercana a ${formatAddress(shipping.address)}`
    : `a ${formatAddress(shipping.address)}`;
  return `La preparamos para enviarla ${where}. Te mandamos el número de seguimiento cuando la despachemos.`;
};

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
  const delivery = await deliveryLine(order);
  const shipping = order.shipping ? shippingLine(order.shipping) : null;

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
      ...(shipping ? [`${shipping.label}: ${shipping.value}`] : []),
      `Total: ${money.format(order.total)}`,
      paidWith,
      "",
      delivery,
      link ? `Ver la compra: ${link}` : "",
      "",
      "Tienda de demostración: el pago es de prueba y no se cobra dinero real.",
    ].filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>`
      + `<p>Mercado Pago aprobó el pago de tu compra <strong>${escapeHtml(order.code)}</strong> del ${dateTime.format(new Date(order.createdAt))}.</p>`
      + `<table style="border-collapse:collapse">${lines.map((line) => line.html).join("")}`
      + (shipping ? `<tr><td style="padding:4px 12px 4px 0">${escapeHtml(shipping.label)}</td><td style="padding:4px 0;text-align:right">${escapeHtml(shipping.value)}</td></tr>` : "")
      + `<tr><td style="padding:8px 12px 0 0"><strong>Total</strong></td><td style="padding:8px 0 0;text-align:right"><strong>${money.format(order.total)}</strong></td></tr></table>`
      + (paidWith ? `<p>${escapeHtml(paidWith)}</p>` : "")
      + `<p>${escapeHtml(delivery)}</p>`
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

// Aviso de envío: despachado (con el número de seguimiento) o listo para retirar en el local.
export const sendShippingEmail = async (order) => {
  const shipping = order.shipping;
  if (!shipping || !["despachado", "listo-para-retirar"].includes(shipping.status)) return false;
  const user = await User.findById(order.user).select("first_name last_name email").lean();
  if (!user) return false;
  const base = appUrl();
  const link = base ? `${base}/orders/${order._id}` : null;
  const greeting = `Hola, ${user.first_name}:`;

  let subject;
  let body;
  if (shipping.status === "despachado") {
    const carrier = CARRIERS[shipping.carrier];
    subject = `Despachamos tu compra ${order.code} · Tienda Gamer`;
    body = [
      `Tu compra ${order.code} ya está en camino con ${shipping.label}.`,
      `Número de seguimiento: ${shipping.trackingNumber}`,
      carrier ? `Podés seguirlo en ${carrier.site} con ese número.` : "",
    ];
  } else {
    const { pickup } = await getShippingSettings();
    subject = `Tu compra ${order.code} está lista para retirar · Tienda Gamer`;
    body = [
      `Tu compra ${order.code} está lista para retirar en el local.`,
      pickup.address ? `Dirección: ${pickup.address}` : "Respondé este email y coordinamos dónde y cuándo retirarla.",
      pickup.hours ? `Horario: ${pickup.hours}` : "",
      `Retira ${shipping.contact.name} con su DNI y el número de compra.`,
    ];
  }
  body = body.filter(Boolean);

  await mailer.send({
    to: user.email,
    name: `${user.first_name} ${user.last_name}`,
    subject,
    text: [greeting, "", ...body, "", link ? `Ver la compra: ${link}` : "", "", "Tienda de demostración: los envíos no se despachan de verdad."]
      .filter((line, i, all) => line !== "" || all[i - 1] !== "").join("\n"),
    html: `<p>${escapeHtml(greeting)}</p>`
      + body.map((line) => `<p>${escapeHtml(line)}</p>`).join("")
      + (link ? `<p><a href="${escapeHtml(link)}">Ver la compra</a></p>` : "")
      + "<p><small>Tienda de demostración: los envíos no se despachan de verdad.</small></p>",
  });
  return true;
};
