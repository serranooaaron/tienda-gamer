// Emails de los datos bancarios: el link para confirmar un cambio y el aviso a todos los
// administradores cuando el cambio se aplica. Cambiar el CBU es la forma más directa de desviar
// pagos, por eso cada cambio pide el email y avisa.
import { renderEmail } from "./emailLayout.js";
import { formatCuit, maskCbu } from "./bankAccount.js";

const dateTime = new Intl.DateTimeFormat("es-AR", { dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

export const bankChangeConfirmEmail = ({ user, link, base, data, minutes }) => {
  const { html, text } = renderEmail({
    preheader: `Confirmá el cambio a la cuenta de ${data.holder} (CBU ${maskCbu(data.cbu)}). El link vence en ${minutes} minutos.`,
    badge: { label: "Confirmá el cambio", tone: "wait" },
    title: "Confirmá los datos bancarios nuevos",
    greeting: `Hola, ${user.first_name}:`,
    intro: ["Pediste cambiar la cuenta donde los compradores transfieren. Hasta que lo confirmes, se sigue mostrando la cuenta anterior."],
    facts: [
      { label: "Titular", value: data.holder },
      { label: "Banco o billetera", value: data.bankName },
      { label: "CBU / CVU", value: data.cbu },
      ...(data.alias ? [{ label: "Alias", value: data.alias }] : []),
      { label: "CUIT", value: formatCuit(data.cuit) },
    ],
    body: [`Revisá cada número contra el home banking antes de confirmar. El link vence en ${minutes} minutos y sirve una sola vez.`],
    cta: { label: "Revisar y confirmar", url: link },
    note: "Si no pediste este cambio, no toques el link y cambiá tu contraseña: alguien entró con tu cuenta.",
    siteUrl: base,
  });
  return { subject: "Confirmá el cambio de datos bancarios · Tienda Gamer", html, text };
};

export const bankChangedEmail = ({ user, base, actorEmail, before, after, at, ip }) => {
  const { html, text } = renderEmail({
    preheader: `${actorEmail} cambió el CBU de ${maskCbu(before?.cbu)} a ${maskCbu(after.cbu)}.`,
    badge: { label: "Aviso de seguridad", tone: "alert" },
    title: "Cambiaron los datos bancarios de la tienda",
    greeting: `Hola, ${user.first_name}:`,
    intro: [["Desde ahora los compradores ven otra cuenta para transferir. Lo confirmó ", { strong: actorEmail }, ` el ${dateTime.format(at)}.`]],
    facts: [
      { label: "Antes", value: before?.cbu ? `${before.holder} · CBU ${maskCbu(before.cbu)}` : "Sin datos cargados" },
      { label: "Ahora", value: `${after.holder} · ${after.bankName} · CBU ${maskCbu(after.cbu)}` },
      ...(ip ? [{ label: "Desde la IP", value: ip }] : []),
    ],
    body: ["Si no lo reconocés, apagá la transferencia en el panel, cargá de nuevo la cuenta correcta y cambiá las contraseñas de los administradores."],
    cta: base ? { label: "Ver los datos en el panel", url: `${base}/admin#transferencia` } : null,
    siteUrl: base,
  });
  return { subject: "Aviso: cambiaron los datos bancarios · Tienda Gamer", html, text };
};
