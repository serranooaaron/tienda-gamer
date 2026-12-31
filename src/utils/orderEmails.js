// Emails de una compra: confirmada, arrepentimiento (pedido, aviso a la tienda y devolución),
// avisos de envío e invitación a opinar.
// El de compra confirmada sale una sola vez, cuando la orden pasa a "pagada".
// El detalle sale de la orden guardada (productos, precios y total de la compra), nunca de lo
// que informe la URL ni del catálogo actual. El formato lo arma renderEmail.
import User from "../models/user.model.js";
import { exactMoney } from "./money.js";
import { appUrl, mailer } from "./mailer.js";
import { renderEmail } from "./emailLayout.js";
import { methodLabel } from "./paymentMethods.js";
import { CARRIERS, formatAddress, wasDispatched } from "./shipping.js";
import { isStaff } from "./roles.js";
import { getShippingSettings } from "../services/settings.service.js";
import { reviewableItems } from "../services/reviews.service.js";

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

const DEMO_PAYMENT = "Tienda de demostración: el pago es de prueba y no se cobra dinero real.";
const DEMO_SHIPPING = "Tienda de demostración: los envíos no se despachan de verdad.";

// Línea del envío en el detalle: "Envío (Andreani a domicilio)" y "$ 8.900", o "Retiro en el local" y "sin costo".
const shippingLine = (shipping) => (shipping.method === "retiro-local"
  ? { label: "Retiro en el local", value: "sin costo", muted: true }
  : { label: `Envío (${shipping.label})`, value: shipping.cost ? money.format(shipping.cost) : "gratis", muted: true });

const lowerFirst = (text) => text.charAt(0).toLowerCase() + text.slice(1);

// Qué sigue con la entrega, para el email de compra confirmada.
const deliveryLine = (order) => {
  const shipping = order.shipping;
  if (!shipping) return "El envío se coordina después de la compra.";
  if (shipping.method === "retiro-local") return "Te avisamos por email cuando la compra esté lista para retirar en el local.";
  const where = shipping.method === "correo-sucursal"
    ? `a la sucursal de Correo Argentino más cercana a ${formatAddress(shipping.address)}`
    : `a ${formatAddress(shipping.address)}`;
  return `La preparamos para enviarla ${where}. Te mandamos el número de seguimiento cuando la despachemos.`;
};

// Saludo y link a la compra para los armados de abajo.
const context = (order, user, base) => ({
  base,
  link: base ? `${base}/orders/${order._id}` : null,
  greeting: `Hola, ${user.first_name}:`,
});

const findBuyer = (order) => User.findById(order.user).select("first_name last_name email role").lean();

// Asunto, HTML y texto plano listos para enviar.
const build = (subject, mail) => ({ subject, ...renderEmail(mail) });

const deliver = (user, email) => mailer.send({
  to: user.email,
  name: `${user.first_name} ${user.last_name}`,
  ...email,
});

// ----- Armados: devuelven asunto y contenido sin tocar la base. Los usa el envío y
// scripts/preview-emails.js para ver cómo quedan.

export const orderPaidEmail = ({ order, user, base }) => {
  const { link, greeting } = context(order, user, base);
  const byTransfer = order.payment?.provider === "transferencia";
  const method = byTransfer ? "transferencia" : methodLabel(order.payment?.method);
  const operation = order.payment?.id ?? null;
  // La transferencia se confirmó por el monto exacto, centavos incluidos.
  const total = byTransfer ? exactMoney(order.total) : money.format(order.total);
  const next = order.shipping?.method === "retiro-local" ? "Te avisamos cuando esté lista para retirar." : "Te avisamos cuando la despachemos.";
  return build(`Compra ${order.code} confirmada · Tienda Gamer`, {
    preheader: `Pagaste ${total}${method ? ` con ${method}` : ""}. ${next}`,
    badge: { label: "Pago aprobado", tone: "ok" },
    title: "¡Tu compra está confirmada!",
    greeting,
    intro: [[byTransfer ? "Confirmamos tu transferencia para la compra " : "Mercado Pago aprobó el pago de tu compra ", { strong: order.code }, ` del ${dateTime.format(new Date(order.createdAt))}.`]],
    items: [
      ...order.items.map((item) => ({ label: `${item.quantity} × ${item.title}`, value: money.format(item.price * item.quantity) })),
      ...(order.discount ? [{ label: `Cupón ${order.discount.code}`, value: `−${money.format(order.discount.amount)}`, muted: true }] : []),
      ...(order.shipping ? [shippingLine(order.shipping)] : []),
    ],
    total: { label: "Total", value: total },
    // El número de operación es el id del pago que informa la API de Mercado Pago, o el de la
    // transferencia que escribió el comprador.
    facts: operation ? [{ label: `${method ? `Pagaste con ${method}` : "Mercado Pago"} · N.º de operación`, value: operation }] : [],
    body: [[{ strong: "Qué sigue: " }, lowerFirst(deliveryLine(order))]],
    cta: link ? { label: "Ver mi compra", url: link } : null,
    note: DEMO_PAYMENT,
    siteUrl: base,
  });
};

export const withdrawalEmail = ({ order, user, base, code, cancelled, wasSubmitted = false }) => {
  const { link, greeting } = context(order, user, base);
  const byTransfer = order.payment?.provider === "transferencia";
  const outcome = cancelled
    ? (wasSubmitted
      ? "Cancelamos la compra y los productos volvieron al stock. Como ya nos mandaste el comprobante, si la transferencia se acreditó te la devolvemos a la cuenta de origen y te escribimos cuando la hagamos."
      : "Como la compra todavía no estaba pagada, la cancelamos y los productos volvieron al stock. No tenés que hacer nada más.")
    : `Vamos a gestionar el reintegro del pago ${byTransfer ? "con una transferencia a la cuenta de origen" : "por Mercado Pago"} y te avisamos por email cuando esté hecho. ${wasDispatched(order)
      ? "También te escribimos con los pasos para devolver el producto. La devolución no tiene costo para vos."
      : "Si todavía no recibiste el producto, no tenés que devolver nada."}`;
  return build(`Arrepentimiento de la compra ${order.code} · trámite ${code}`, {
    preheader: `Guardá el número de trámite ${code}.`,
    badge: { label: "Arrepentimiento recibido", tone: "info" },
    title: "Recibimos tu pedido de arrepentimiento",
    greeting,
    intro: [["Recibimos tu pedido de arrepentimiento de la compra ", { strong: order.code }, ` del ${dateTime.format(new Date(order.createdAt))}.`]],
    facts: [{ label: "Número de trámite", value: code }],
    body: [outcome],
    cta: link ? { label: "Ver la compra", url: link } : null,
    note: DEMO_PAYMENT,
    siteUrl: base,
  });
};

// Para la tienda: hay plata que devolver o, si nadie había confirmado la transferencia
// (unconfirmed), hay que mirar si entró.
export const withdrawalStaffEmail = ({ order, user, base, unconfirmed = false }) => {
  const { link, greeting } = context(order, user, base);
  const byTransfer = order.payment?.provider === "transferencia";
  const method = byTransfer ? "Transferencia" : methodLabel(order.payment?.method) || "Mercado Pago";
  const operation = byTransfer ? order.transfer?.operationNumber : order.payment?.id;
  const amount = exactMoney(order.total);
  const next = unconfirmed
    ? "La compra ya se canceló y los productos volvieron al stock. Fijate si la transferencia se acreditó: si entró, devolvela a la cuenta de origen. En los dos casos, registralo desde la compra."
    : byTransfer
      ? "Hacé la transferencia a la cuenta de origen y registrá su número desde la compra: ahí se cancela, los productos vuelven al stock y le avisamos al comprador."
      : "Devolvé el pago desde la cuenta de Mercado Pago. Cuando Mercado Pago lo confirme, la compra se cancela sola, los productos vuelven al stock y le avisamos al comprador.";
  return build(unconfirmed ? `Hay que revisar una transferencia: arrepentimiento de ${order.code}` : `Hay que devolver ${amount}: arrepentimiento de ${order.code}`, {
    preheader: `Trámite ${order.withdrawal.code}. ${method}, ${amount}.`,
    badge: { label: unconfirmed ? "Para revisar" : "Para devolver", tone: "alert" },
    title: "Un comprador pidió el arrepentimiento",
    greeting,
    intro: [["Pidieron el arrepentimiento de la compra ", { strong: order.code }, ` del ${dateTime.format(new Date(order.createdAt))}.`]],
    facts: [
      { label: "Número de trámite", value: order.withdrawal.code },
      { label: "Monto", value: amount },
      { label: operation ? `${method} · N.º de operación` : "Forma de pago", value: operation || method },
    ],
    body: [
      [{ strong: "Qué hacer: " }, next],
      ...(wasDispatched(order) ? ["La compra ya se había despachado: coordiná con el comprador la vuelta de los productos, sin costo para él."] : []),
      ...(order.withdrawal.reason ? [`Motivo que escribió: ${order.withdrawal.reason}`] : []),
    ],
    cta: link ? { label: "Ver la compra", url: link } : null,
    note: DEMO_PAYMENT,
    siteUrl: base,
  });
};

// Para el comprador: la devolución está hecha, o la transferencia nunca entró.
export const refundEmail = ({ order, user, base }) => {
  const { link, greeting } = context(order, user, base);
  const { refund, code } = order.withdrawal;
  const byTransfer = order.payment?.provider === "transferencia";
  const amount = exactMoney(refund.amount);
  const common = { greeting, cta: link ? { label: "Ver la compra", url: link } : null, note: DEMO_PAYMENT, siteUrl: base };
  if (!refund.credited) {
    return build(`La transferencia de la compra ${order.code} no se acreditó · Tienda Gamer`, {
      ...common,
      preheader: "La compra ya está cancelada y no hay un pago para devolver.",
      badge: { label: "Trámite cerrado", tone: "info" },
      title: "No encontramos tu transferencia",
      intro: [["Revisamos la cuenta por el arrepentimiento de la compra ", { strong: order.code }, " y la transferencia no se acreditó, así que no hay un pago para devolver."]],
      facts: [{ label: "Número de trámite", value: code }],
      body: ["Si en tu banco figura como enviada, respondé este email con el comprobante y lo volvemos a mirar."],
    });
  }
  return build(`Devolvimos el pago de la compra ${order.code} · Tienda Gamer`, {
    ...common,
    preheader: `Son ${amount}${byTransfer ? ", con una transferencia a la cuenta de origen" : ", por Mercado Pago"}.`,
    badge: { label: "Pago devuelto", tone: "ok" },
    title: "Ya te devolvimos el pago",
    intro: [["Terminamos el arrepentimiento de la compra ", { strong: order.code }, `: te devolvimos ${amount} ${byTransfer ? "con una transferencia a la cuenta de origen" : "por Mercado Pago"}.`]],
    facts: [
      { label: "Número de trámite", value: code },
      { label: "Monto", value: amount },
      { label: "N.º de operación", value: refund.reference },
    ],
    body: [byTransfer
      ? "Puede tardar unas horas en verse en tu cuenta."
      : "Según el medio de pago, puede tardar unos días en verse en tu cuenta o en el resumen de la tarjeta."],
  });
};

// Despachado (con el número de seguimiento) o listo para retirar en el local.
export const shippingEmail = ({ order, user, base, pickup }) => {
  const { link, greeting } = context(order, user, base);
  const shipping = order.shipping;
  if (shipping.status === "despachado") {
    const carrier = CARRIERS[shipping.carrier];
    return build(`Despachamos tu compra ${order.code} · Tienda Gamer`, {
      preheader: `Ya está en camino con ${shipping.label}. Seguimiento: ${shipping.trackingNumber}.`,
      badge: { label: "En camino", tone: "ok" },
      title: "Tu compra ya está en camino",
      greeting,
      intro: [["Despachamos tu compra ", { strong: order.code }, ` con ${shipping.label}.`]],
      facts: [{ label: "Número de seguimiento", value: shipping.trackingNumber }],
      body: carrier ? [`Podés seguirlo en ${carrier.site} con ese número.`] : [],
      cta: link ? { label: "Seguir mi compra", url: link } : null,
      note: DEMO_SHIPPING,
      siteUrl: base,
    });
  }
  return build(`Tu compra ${order.code} está lista para retirar · Tienda Gamer`, {
    preheader: pickup.address ? `Retirala en ${pickup.address}.` : "Ya podés retirarla en el local.",
    badge: { label: "Lista para retirar", tone: "ok" },
    title: "Tu compra está lista para retirar",
    greeting,
    intro: [["Tu compra ", { strong: order.code }, " ya te espera en el local."]],
    facts: [
      ...(pickup.address ? [{ label: "Dirección", value: pickup.address }] : []),
      ...(pickup.hours ? [{ label: "Horario", value: pickup.hours }] : []),
    ],
    body: [
      ...(pickup.address ? [] : ["Respondé este email y coordinamos dónde y cuándo retirarla."]),
      `Retira ${shipping.contact.name} con su DNI y el número de compra.`,
    ],
    cta: link ? { label: "Ver la compra", url: link } : null,
    note: DEMO_SHIPPING,
    siteUrl: base,
  });
};

// Compra entregada: invita a opinar de lo que recibió. Con un producto lleva directo a su reseña;
// con varios, a la compra, que tiene el link de cada uno.
export const reviewInviteEmail = ({ order, items, user, base }) => {
  const { link, greeting } = context(order, user, base);
  const [first] = items;
  const single = items.length === 1;
  const pickup = order.shipping?.method === "retiro-local";
  return build(single ? `¿Qué te pareció ${first.title}? · Tienda Gamer` : `¿Qué te parecieron los productos de tu compra ${order.code}? · Tienda Gamer`, {
    preheader: "Tu opinión ayuda a quien está por elegir.",
    badge: { label: pickup ? "Compra retirada" : "Compra entregada", tone: "ok" },
    title: single ? "¿Qué te pareció tu compra?" : "¿Qué te parecieron tus productos?",
    greeting,
    intro: [[
      pickup ? "Ya retiraste tu compra " : "Ya recibiste tu compra ", { strong: order.code },
      ...(single ? [". Contanos cómo te resultó ", { strong: first.title }, "."] : [". Contanos cómo te resultó cada producto:"]),
    ]],
    items: single ? [] : items.map((item) => ({ label: item.title, value: item.quantity === 1 ? "1 unidad" : `${item.quantity} unidades` })),
    body: ["Elegí de 1 a 5 estrellas y, si querés, escribí un comentario. Se publica con tu nombre y la inicial de tu apellido."],
    cta: link ? { label: single ? "Dejar mi reseña" : "Elegir un producto y opinar", url: single ? `${base}/products/${first.product}#resenas` : link } : null,
    note: "Te lo pedimos una sola vez por compra. Si no querés opinar, no tenés que hacer nada.",
    siteUrl: base,
  });
};

// ----- Envíos: buscan a quien compró y mandan el email. false si la cuenta ya no existe.

export const sendOrderPaidEmail = async (order) => {
  const user = await findBuyer(order);
  if (!user) return false;
  await deliver(user, orderPaidEmail({ order, user, base: appUrl() }));
  return true;
};

// Constancia del botón de arrepentimiento: el número de trámite y qué pasa con la compra.
export const sendWithdrawalEmail = async (order, { code, cancelled, wasSubmitted = false }) => {
  const user = await findBuyer(order);
  if (!user) return false;
  await deliver(user, withdrawalEmail({ order, user, base: appUrl(), code, cancelled, wasSubmitted }));
  return true;
};

// La devolución de un arrepentimiento, ya resuelta.
export const sendRefundEmail = async (order) => {
  const user = await findBuyer(order);
  if (!user) return false;
  await deliver(user, refundEmail({ order, user, base: appUrl() }));
  return true;
};

// false si no hay nada para opinar: ya dejó sus reseñas, los productos no siguen a la venta o la
// cuenta es de la tienda.
export const sendReviewInviteEmail = async (order) => {
  const user = await findBuyer(order);
  if (!user || isStaff(user.role)) return false;
  const items = (await reviewableItems(order)).filter((item) => !item.reviewed);
  if (!items.length) return false;
  await deliver(user, reviewInviteEmail({ order, items, user, base: appUrl() }));
  return true;
};

export const sendShippingEmail = async (order) => {
  if (!order.shipping || !["despachado", "listo-para-retirar"].includes(order.shipping.status)) return false;
  const user = await findBuyer(order);
  if (!user) return false;
  const pickup = order.shipping.status === "listo-para-retirar" ? (await getShippingSettings()).pickup : null;
  await deliver(user, shippingEmail({ order, user, base: appUrl(), pickup }));
  return true;
};
