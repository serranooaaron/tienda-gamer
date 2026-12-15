// Formato común de todos los emails de la tienda: arma el HTML y el texto plano con los mismos
// datos, así las dos versiones nunca dicen cosas distintas.
//
// El HTML está hecho para clientes de correo, no para navegadores: tablas de 600 px con los
// estilos en línea (Gmail y Outlook descartan buena parte del CSS), sin imágenes (el nombre de la
// tienda es texto y se ve aunque el cliente las bloquee) y con los colores de public/css/styles.css.
// El modo oscuro lo activan Apple Mail, Mail de iOS y Outlook con prefers-color-scheme; Gmail
// invierte por su cuenta, por eso la franja de arriba ya es oscura (índigo, como el pie del sitio) y
// el botón lleva texto índigo sobre verde, que se lee en los dos casos.
import { escapeHtml } from "./mailer.js";

// Tokens de la tienda (tema claro y oscuro de styles.css).
const C = {
  bg: "#f3f2f8", surface: "#fbfbfe", surface2: "#ecebf5", border: "#d9d7e8",
  text: "#140d4f", muted: "#56527a", price: "#11703f", link: "#1f6f63",
  indigo: "#140d4f", verde: "#2dd881", menta: "#6fedb7", bandText: "#f4f3fb",
  warnFill: "#f5b83d", danger: "#b42318",
  dark: { bg: "#0f1216", surface: "#181c22", surface2: "#20252c", border: "#2a313a", text: "#eef1f4", muted: "#9aa4b1", accent: "#6fedb7" },
};

// Color de la etiqueta de estado. Cada una trae su propio fondo: se lee igual en claro y en oscuro.
const BADGES = {
  ok: { bg: C.verde, fg: C.indigo, icon: "✓" },
  wait: { bg: C.warnFill, fg: C.indigo, icon: "◷" },
  alert: { bg: C.danger, fg: "#ffffff", icon: "!" },
  info: { bg: C.indigo, fg: C.bandText, icon: "→" },
};

const FONT = "'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// Un párrafo es un texto o una lista de partes; { strong: "..." } va en negrita.
const toParts = (paragraph) => (Array.isArray(paragraph) ? paragraph : [paragraph]).filter((part) => part !== null && part !== undefined && part !== "");
const partHtml = (part) => (typeof part === "object"
  ? `<strong class="em-text" style="color:${C.text}">${escapeHtml(part.strong)}</strong>`
  : escapeHtml(part));
const partText = (part) => (typeof part === "object" ? String(part.strong) : String(part));
const paragraphText = (paragraph) => toParts(paragraph).map(partText).join("");
const paragraphHtml = (paragraph) => toParts(paragraph).map(partHtml).join("");

const CSS = `
body,.em-body{margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%}
table{border-collapse:collapse}
a{color:${C.link}}
@media (max-width:620px){
  .em-card{width:100%!important;border-radius:0!important;border-left:0!important;border-right:0!important}
  .em-outer{padding:0!important}
  .em-pad{padding-left:20px!important;padding-right:20px!important}
  .em-title{font-size:24px!important}
}
@media (prefers-color-scheme:dark){
  body,.em-body,.em-bg{background:${C.dark.bg}!important}
  .em-card{background:${C.dark.surface}!important;border-color:${C.dark.border}!important}
  .em-text{color:${C.dark.text}!important}
  .em-muted{color:${C.dark.muted}!important}
  .em-line{border-color:${C.dark.border}!important}
  .em-box{background:${C.dark.surface2}!important}
  .em-link,.em-price{color:${C.dark.accent}!important}
}
[data-ogsc] .em-card{background:${C.dark.surface}!important}
[data-ogsc] .em-text{color:${C.dark.text}!important}
[data-ogsc] .em-muted{color:${C.dark.muted}!important}
[data-ogsc] .em-link,[data-ogsc] .em-price{color:${C.dark.accent}!important}
`;

const row = (inner, { pad = "16px 32px 0", extra = "", cls = "em-pad" } = {}) =>
  `<tr><td class="${cls}" style="padding:${pad};${extra}">${inner}</td></tr>`;

// Detalle con montos: productos, envío y total.
const itemsHtml = (items, total) => {
  const cells = items.map((item) => {
    const cls = item.muted ? "em-muted" : "em-text";
    const color = item.muted ? C.muted : C.text;
    return `<tr><td class="${cls} em-line" style="padding:10px 0;border-bottom:1px solid ${C.border};color:${color};word-break:break-word">${escapeHtml(item.label)}</td>`
      + `<td class="${cls} em-line" align="right" style="padding:10px 0 10px 12px;border-bottom:1px solid ${C.border};color:${color};white-space:nowrap">${escapeHtml(item.value)}</td></tr>`;
  }).join("");
  const totalRow = total
    ? `<tr><td class="em-text" style="padding:14px 0 0;font-weight:800;font-size:18px;color:${C.text}">${escapeHtml(total.label)}</td>`
      + `<td class="em-price" align="right" style="padding:14px 0 0 12px;font-weight:800;font-size:22px;color:${C.price};white-space:nowrap">${escapeHtml(total.value)}</td></tr>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="font:400 15px/1.4 ${FONT}">${cells}${totalRow}</table>`;
};

// Caja destacada con datos para copiar: número de operación, de seguimiento, de trámite.
const boxHtml = (facts) => {
  const lines = facts.map((fact, i) => `${i ? '<div style="height:12px;line-height:12px;font-size:0">&nbsp;</div>' : ""}`
    + `<span class="em-muted" style="color:${C.muted};font-size:13px">${escapeHtml(fact.label)}</span><br>`
    + `<strong class="em-text" style="color:${C.text};font-size:17px;letter-spacing:.02em;word-break:break-word;overflow-wrap:anywhere">${escapeHtml(fact.value)}</strong>`).join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-box" style="background:${C.surface2};border-radius:10px">`
    + `<tr><td style="padding:16px 18px;font:400 14px/1.5 ${FONT}">${lines}</td></tr></table>`;
};

// Botón que se ve igual en Outlook de escritorio: celda con fondo y link con relleno.
const buttonHtml = (cta) => `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`
  + `<td style="background:${C.verde};border-radius:10px">`
  + `<a href="${escapeHtml(cta.url)}" target="_blank" style="display:inline-block;padding:14px 28px;font:700 16px/1 ${FONT};color:${C.indigo};text-decoration:none;border-radius:10px">${escapeHtml(cta.label)} &rarr;</a>`
  + `</td></tr></table>`;

/**
 * Arma un email con el formato de la tienda.
 * @param {object} mail
 * @param {string} mail.preheader  texto que la bandeja muestra debajo del asunto
 * @param {{label: string, tone: "ok"|"wait"|"alert"|"info"}} [mail.badge]
 * @param {string} mail.title
 * @param {string} [mail.greeting]  "Hola, Ana:"
 * @param {Array} [mail.intro]  párrafos antes del detalle
 * @param {Array<{label: string, value: string, muted?: boolean}>} [mail.items]
 * @param {{label: string, value: string}} [mail.total]
 * @param {Array<{label: string, value: string}>} [mail.facts]  caja destacada
 * @param {Array} [mail.body]  párrafos después del detalle
 * @param {{label: string, url: string}} [mail.cta]
 * @param {string} [mail.note]  aclaración chica al pie
 * @param {string|null} [mail.siteUrl]  dirección del sitio para el pie
 * @returns {{html: string, text: string}}
 */
export const renderEmail = ({ preheader = "", badge = null, title, greeting = "", intro = [], items = [], total = null, facts = [], body = [], cta = null, note = "", siteUrl = null }) => {
  // ----- Texto plano: los mismos datos, en orden de lectura.
  const text = [
    greeting,
    "",
    ...intro.map(paragraphText).flatMap((line) => [line, ""]),
    ...items.map((item) => `${item.label}: ${item.value}`),
    ...(total ? [`${total.label}: ${total.value}`] : []),
    ...(items.length || total ? [""] : []),
    ...facts.map((fact) => `${fact.label}: ${fact.value}`),
    ...(facts.length ? [""] : []),
    ...body.map(paragraphText).flatMap((line) => [line, ""]),
    ...(cta ? [`${cta.label}: ${cta.url}`, ""] : []),
    note,
    "",
    siteUrl ? `Tienda Gamer · ${siteUrl}` : "Tienda Gamer",
  ]
    // Sin líneas vacías repetidas ni al principio.
    .filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== ""))
    .join("\n")
    .trim();

  // ----- HTML
  const tone = badge ? BADGES[badge.tone] ?? BADGES.info : null;
  const parts = [];

  parts.push(row(
    (tone ? `<span style="display:inline-block;background:${tone.bg};color:${tone.fg};font:700 12px/1 ${FONT};letter-spacing:.06em;text-transform:uppercase;padding:7px 12px;border-radius:999px">${tone.icon} ${escapeHtml(badge.label)}</span>` : "")
    + `<h1 class="em-text em-title" style="margin:${tone ? 16 : 0}px 0 8px;font:800 28px/1.2 ${FONT};color:${C.text}">${escapeHtml(title)}</h1>`
    + (greeting ? `<p class="em-text" style="margin:16px 0 0;font:600 16px/1.5 ${FONT};color:${C.text}">${escapeHtml(greeting)}</p>` : "")
    + intro.map((paragraph) => `<p class="em-muted" style="margin:8px 0 0;font:400 16px/1.5 ${FONT};color:${C.muted}">${paragraphHtml(paragraph)}</p>`).join(""),
    { pad: "32px 32px 0" },
  ));
  if (items.length || total) parts.push(row(itemsHtml(items, total), { pad: "20px 32px 0" }));
  if (facts.length) parts.push(row(boxHtml(facts), { pad: "20px 32px 0" }));
  if (body.length) {
    parts.push(row(body.map((paragraph) => `<p class="em-text" style="margin:0 0 10px;font:400 15px/1.55 ${FONT};color:${C.text}">${paragraphHtml(paragraph)}</p>`).join(""), { pad: "20px 32px 0" }));
  }
  if (cta) parts.push(row(buttonHtml(cta), { pad: "16px 32px 0" }));

  const footer = (note ? `${escapeHtml(note)}<br>` : "")
    + (siteUrl ? `<a class="em-link" href="${escapeHtml(siteUrl)}" target="_blank" style="color:${C.link}">Tienda Gamer</a> · Respondé este email si tenés dudas.` : "Tienda Gamer · Respondé este email si tenés dudas.");
  parts.push(`<tr><td class="em-pad" style="padding:32px 32px 0"></td></tr>`);
  parts.push(row(`<span class="em-muted" style="color:${C.muted}">${footer}</span>`, {
    pad: "20px 32px 24px",
    extra: `border-top:1px solid ${C.border};font:400 12px/1.6 ${FONT}`,
    cls: "em-pad em-line",
  }));

  const html = `<!DOCTYPE html>
<html lang="es-AR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body class="em-body" style="margin:0;padding:0;background:${C.bg}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" style="background:${C.bg}">
<tr><td class="em-outer" align="center" style="padding:24px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" class="em-card" style="width:600px;max-width:600px;background:${C.surface};border:1px solid ${C.border};border-radius:16px;overflow:hidden">
<tr><td class="em-pad" style="background:${C.indigo};padding:20px 32px"><span style="font:800 20px/1 ${FONT};letter-spacing:.08em;color:${C.menta}">TIENDA<span style="color:${C.bandText}"> GAMER</span></span></td></tr>
<tr><td style="height:4px;line-height:4px;font-size:0;background:${C.verde};background-image:linear-gradient(90deg,${C.verde},${C.menta})">&nbsp;</td></tr>
${parts.join("\n")}
</table>
</td></tr>
</table>
</body>
</html>`;

  return { html, text };
};
