// Emails de un pago que se aprobó pero no paga ninguna compra: a quien compró, que se lo van a
// devolver; a la tienda, que hay que hacer el reintegro.
import { renderEmail } from "./emailLayout.js";
import { exactMoney } from "./money.js";
import { methodLabel } from "./paymentMethods.js";

const linkTo = (order, base) => (base ? `${base}/orders/${order._id}` : null);
const build = (subject, mail) => ({ subject, ...renderEmail(mail) });

const facts = (unused) => [
  { label: "Monto", value: exactMoney(unused.amount) },
  { label: `${methodLabel(unused.method) || "Mercado Pago"} · N.º de operación`, value: unused.id },
];

export const unusedPaymentBuyerEmail = ({ order, unused, user, base }) => {
  const link = linkTo(order, base);
  const duplicated = unused.reason === "pago-duplicado";
  return build(`Te vamos a devolver un pago de la compra ${order.code} · Tienda Gamer`, {
    preheader: `Son ${exactMoney(unused.amount)}. No tenés que hacer nada.`,
    badge: { label: "Pago para devolver", tone: "info" },
    title: duplicated ? "Recibimos dos pagos por la misma compra" : "Tu pago llegó con la compra cancelada",
    greeting: `Hola, ${user.first_name}:`,
    intro: [duplicated
      ? ["La compra ", { strong: order.code }, " ya estaba pagada y Mercado Pago aprobó otro pago. Tu compra sigue en marcha con el primero."]
      : ["Mercado Pago aprobó un pago de la compra ", { strong: order.code }, " cuando ya estaba cancelada y los productos habían vuelto al stock."]],
    facts: facts(unused),
    body: [
      [{ strong: "Qué sigue: " }, "te lo vamos a devolver por el mismo medio de pago. No tenés que hacer nada."],
      ...(duplicated ? [] : ["Si todavía querés los productos, podés armar el carrito de nuevo."]),
    ],
    cta: link ? { label: "Ver la compra", url: link } : null,
    note: "Tienda de demostración: el pago es de prueba y no se cobra dinero real.",
    siteUrl: base,
  });
};

export const unusedPaymentStaffEmail = ({ order, unused, user, base }) => {
  const link = linkTo(order, base);
  return build(`Pago para reintegrar: ${order.code} por ${exactMoney(unused.amount)}`, {
    preheader: `Devolvé el pago ${unused.id} desde la cuenta de Mercado Pago.`,
    badge: { label: "Para reintegrar", tone: "alert" },
    title: "Hay un pago para reintegrar",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["Mercado Pago aprobó un pago de la compra ", { strong: order.code }, unused.reason === "pago-duplicado" ? ", que ya estaba pagada con otro." : ", que ya estaba cancelada."]],
    facts: facts(unused),
    body: [
      "Buscalo por su número en la actividad de Mercado Pago y devolvelo desde ahí. Cuando Mercado Pago confirme el reintegro, sale solo de la lista de Ventas.",
      "A quien compró también le llega un aviso de que se lo van a devolver.",
    ],
    cta: link ? { label: "Ver la compra", url: link } : null,
    siteUrl: base,
  });
};
