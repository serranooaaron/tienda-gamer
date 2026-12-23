// Emails del pago por transferencia: los datos para transferir, el comprobante recibido, el aviso
// a la tienda y el comprobante rechazado. El de pago confirmado es el de compra confirmada
// (orderEmails.js), que ya distingue la transferencia de Mercado Pago.
import { renderEmail } from "./emailLayout.js";
import { formatCuit } from "./bankAccount.js";
import { exactMoney } from "./money.js";

// Con centavos si el total los tiene: es el monto exacto que se transfiere y se busca en la cuenta.
const money = { format: exactMoney };
const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

const linkTo = (order, base) => (base ? `${base}/orders/${order._id}` : null);

// Datos de la cuenta tal como se guardaron en la compra.
export const bankFacts = (bank, total) => [
  { label: "Monto exacto", value: money.format(total) },
  { label: "Titular", value: bank.holder },
  { label: "Banco o billetera", value: bank.bankName },
  { label: "CBU / CVU", value: bank.cbu },
  ...(bank.alias ? [{ label: "Alias", value: bank.alias }] : []),
  { label: "CUIT", value: formatCuit(bank.cuit) },
];

const build = (subject, mail) => ({ subject, ...renderEmail(mail) });

export const transferInstructionsEmail = ({ order, user, base }) => {
  const link = linkTo(order, base);
  return build(`Datos para transferir: compra ${order.code} · Tienda Gamer`, {
    preheader: `Transferí ${money.format(order.total)} y mandanos el comprobante antes del ${dateTime.format(new Date(order.transfer.deadline))}.`,
    badge: { label: "Esperando tu transferencia", tone: "wait" },
    title: "Reservamos tu compra",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["Guardamos los productos de la compra ", { strong: order.code }, ` hasta el ${dateTime.format(new Date(order.transfer.deadline))}. Transferí el monto exacto a esta cuenta:`]],
    facts: bankFacts(order.transfer.bank, order.total),
    body: [
      [{ strong: "Después de transferir: " }, "entrá a la compra y mandanos el comprobante o el número de operación. Sin eso no podemos confirmar el pago ni despachar."],
      "Si el plazo vence sin comprobante, la compra se cancela y los productos vuelven al stock.",
    ],
    cta: link ? { label: "Mandar el comprobante", url: link } : null,
    note: "Tienda de demostración: no transfieras dinero real.",
    siteUrl: base,
  });
};

export const transferReceivedEmail = ({ order, user, base }) => {
  const link = linkTo(order, base);
  return build(`Recibimos tu comprobante: compra ${order.code} · Tienda Gamer`, {
    preheader: "Lo revisamos y te avisamos por email cuando confirmemos el pago.",
    badge: { label: "Esperando confirmación", tone: "wait" },
    title: "Recibimos tu comprobante",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["Ya tenemos el comprobante de la compra ", { strong: order.code }, ". Lo revisamos contra la cuenta y te avisamos por email cuando confirmemos el pago."]],
    facts: [
      { label: "Total", value: money.format(order.total) },
      ...(order.transfer.operationNumber ? [{ label: "N.º de operación", value: order.transfer.operationNumber }] : []),
    ],
    body: ["Mientras tanto tus productos siguen reservados. La preparamos apenas confirmemos el pago."],
    cta: link ? { label: "Ver la compra", url: link } : null,
    note: "Tienda de demostración: no se cobra dinero real.",
    siteUrl: base,
  });
};

// Para ventas y el administrador.
export const transferToReviewEmail = ({ order, user, base }) => {
  const link = linkTo(order, base);
  return build(`Comprobante para revisar: ${order.code} por ${money.format(order.total)}`, {
    preheader: `Revisá que entraron ${money.format(order.total)} en la cuenta antes de confirmar.`,
    badge: { label: "Para revisar", tone: "info" },
    title: "Llegó un comprobante de transferencia",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["La compra ", { strong: order.code }, " espera que alguien confirme el pago."]],
    facts: [
      { label: "Monto a buscar en la cuenta", value: money.format(order.total) },
      { label: "N.º de operación", value: order.transfer.operationNumber || "No lo escribió: mirá el comprobante" },
      { label: "Comprobantes", value: String(order.transfer.receipts.length) },
    ],
    body: [
      ...(order.transfer.duplicates?.length ? [[{ strong: "Ojo: " }, `el mismo número de operación o el mismo archivo aparece en ${order.transfer.duplicates.join(", ")}.`]] : []),
      "Confirmá solo cuando veas la plata acreditada en la cuenta, no por el comprobante.",
    ],
    cta: link ? { label: "Revisar el pago", url: link } : null,
    siteUrl: base,
  });
};

export const transferRejectedEmail = ({ order, user, base }) => {
  const link = linkTo(order, base);
  return build(`Revisá el pago de la compra ${order.code} · Tienda Gamer`, {
    preheader: `No pudimos confirmar tu transferencia. Tenés hasta el ${dateTime.format(new Date(order.transfer.deadline))} para mandar otro comprobante.`,
    badge: { label: "Falta un dato", tone: "alert" },
    title: "No pudimos confirmar tu transferencia",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["Revisamos el comprobante de la compra ", { strong: order.code }, " y no pudimos confirmar el pago."]],
    facts: [{ label: "Qué pasó", value: order.transfer.rejectReason }],
    body: [
      `Tus productos siguen reservados hasta el ${dateTime.format(new Date(order.transfer.deadline))}. Mandanos otro comprobante o el número de operación desde la compra.`,
      "Si ya transferiste y creés que es un error, respondé este email.",
    ],
    cta: link ? { label: "Mandar otro comprobante", url: link } : null,
    note: "Tienda de demostración: no se cobra dinero real.",
    siteUrl: base,
  });
};
