// Email con las novedades de los favoritos: bajas de precio y productos que volvieron a tener
// stock. Uno por persona con todo lo que cambió; el formato lo arma renderEmail.
import { renderEmail } from "./emailLayout.js";

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const MAX_ITEMS = 10;

// "Bajó a $ 89.990 (lo viste a $ 99.990)", "Volvió el stock: $ 89.990"...
const changeText = (change) => {
  const price = money.format(change.price);
  if (change.backInStock && change.previousPrice) return `Volvió el stock y bajó a ${price} (lo viste a ${money.format(change.previousPrice)})`;
  if (change.backInStock) return `Volvió el stock: ${price}`;
  return `Bajó a ${price} (lo viste a ${money.format(change.previousPrice)})`;
};

const subjectOf = (changes) => {
  if (changes.length > 1) return `${changes.length} novedades en tus favoritos · Tienda Gamer`;
  const [change] = changes;
  return change.backInStock
    ? `Volvió el stock de ${change.title} · Tienda Gamer`
    : `${change.title} bajó de precio · Tienda Gamer`;
};

/**
 * @param {object} args
 * @param {{first_name: string}} args.user
 * @param {Array<{productId: string, title: string, price: number, previousPrice: number|null, backInStock: boolean}>} args.changes
 * @param {string|null} args.base  dirección del sitio (APP_URL)
 */
export const favoritesEmail = ({ user, changes, base }) => {
  const shown = changes.slice(0, MAX_ITEMS);
  const rest = changes.length - shown.length;
  // Un producto que volvió y además bajó cuenta como "volvió": la baja se lee en su línea.
  const back = changes.filter((change) => change.backInStock).length;
  const cheaper = changes.length - back;
  const backText = cheaper
    ? (back === 1 ? "uno volvió" : `${back} volvieron`)
    : (back === 1 ? "un producto volvió" : `${back} productos volvieron`);
  const summary = [
    cheaper ? `${cheaper === 1 ? "un producto bajó" : `${cheaper} productos bajaron`} de precio` : null,
    back ? `${backText} a tener stock` : null,
  ].filter(Boolean).join(" y ");

  return {
    subject: subjectOf(changes),
    ...renderEmail({
      preheader: `De tus favoritos, ${summary}.`,
      badge: { label: "Favoritos", tone: "info" },
      title: "Novedades de tus favoritos",
      greeting: `Hola, ${user.first_name}:`,
      intro: [`De los productos que guardaste, ${summary}. Los precios pueden volver a cambiar.`],
      items: shown.map((change) => ({ label: change.title, value: changeText(change) })),
      body: rest > 0 ? [`Y ${rest === 1 ? "otro más" : `${rest} más`} en tus favoritos.`] : [],
      cta: base ? { label: "Ver mis favoritos", url: `${base}/favoritos` } : null,
      note: "Te escribimos porque tenés los avisos prendidos en tus favoritos. Los podés apagar desde esa página.",
      siteUrl: base,
    }),
  };
};
