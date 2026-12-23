// Aviso al administrador general: productos que acaban de quedar con pocas unidades.
import { renderEmail } from "./emailLayout.js";

const MAX_ITEMS = 15;

const unitsText = (stock) => (stock === 0 ? "Sin stock" : stock === 1 ? "Queda 1 unidad" : `Quedan ${stock} unidades`);
const favoritesText = (count) => (count ? ` · ${count} ${count === 1 ? "persona lo tiene" : "personas lo tienen"} en favoritos` : "");

/**
 * @param {object} args
 * @param {{first_name: string}} args.user
 * @param {Array<{title: string, code: string, stock: number, favorites: number}>} args.products
 * @param {string|null} args.base
 */
export const lowStockEmail = ({ user, products, base }) => {
  const shown = products.slice(0, MAX_ITEMS);
  const rest = products.length - shown.length;
  const one = products.length === 1;
  const out = products.filter((product) => product.stock === 0).length;
  return {
    subject: one
      ? `${products[0].stock === 0 ? "Sin stock" : "Stock bajo"}: ${products[0].title} · Tienda Gamer`
      : `${products.length} productos con stock bajo · Tienda Gamer`,
    ...renderEmail({
      preheader: out ? `${out} ${out === 1 ? "producto se quedó" : "productos se quedaron"} sin stock.` : "Quedan pocas unidades.",
      badge: { label: "Stock bajo", tone: out ? "alert" : "wait" },
      title: one ? "Un producto se está quedando sin stock" : "Productos que se están quedando sin stock",
      greeting: `Hola, ${user.first_name}:`,
      intro: ["Estos productos a la venta quedaron con 3 unidades o menos. Los que más gente tiene en favoritos van primero dentro de cada cantidad."],
      items: shown.map((product) => ({ label: `${product.title} (${product.code})`, value: `${unitsText(product.stock)}${favoritesText(product.favorites)}` })),
      body: rest > 0 ? [`Y ${rest === 1 ? "otro más" : `${rest} más`} en el panel.`] : [],
      cta: base ? { label: "Ver el stock en el panel", url: `${base}/admin#stock-bajo` } : null,
      note: "Te avisamos una vez por producto: si lo reponés y vuelve a bajar, te escribimos de nuevo.",
      siteUrl: base,
    }),
  };
};
