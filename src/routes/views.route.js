import express from "express";
import mongoose from "mongoose";
import Product from "../models/product.model.js";
import Cart from "../models/cart.model.js";
import Order from "../models/order.model.js";
import { ORDERS_LIMIT } from "./orders.route.js";
import { accentInsensitiveRegex, escapeRegex } from "../utils/regex.js";
import { readdir } from "node:fs/promises";
import path from "node:path";
import __dirname from "../../dirname.js";
import { requireAdmin, requireAuth, requireStaff } from "../middlewares/auth.middleware.js";
import { isAdminRole, isStaff } from "../utils/roles.js";
import { usersPanel } from "../services/users.service.js";
import { bankHistory, findPendingChange, getBankSettings } from "../services/bank.service.js";
import { MAX_RECEIPTS_PER_ORDER, TRANSFER_HOURS, currentDuplicates, findReceipt, transferQueue } from "../services/transfer.service.js";
import { formatCuit, maskCbu } from "../utils/bankAccount.js";
import { EXTENSIONS, MAX_RECEIPTS_PER_SUBMIT } from "../utils/receiptUpload.js";
import { CATEGORY_LABELS } from "../utils/handlebars.js";
import { listProductImages } from "../services/productImages.service.js";
import { passwordChecks } from "../../public/js/passwordPolicy.js";
import { findValidReset } from "../utils/passwordReset.js";
import { VERIFY_HOURS, findValidVerification } from "../utils/emailVerification.js";
import { buildFaq } from "../data/faq.js";
import User from "../models/user.model.js";
import { CATEGORIES as CATALOG, GROUPS, specSheet } from "../../public/js/catalogSchema.js";
import { ORDER_TTL_MINUTES, confirmPayment } from "../services/payments.service.js";
import { PaymentError, paymentsConfigured } from "../services/mercadoPago.js";
import { refundQueue } from "../services/unusedPayments.service.js";
import { safeNext } from "../utils/nextPath.js";
import { clearInterests, readInterests, recordInterest, topInterest } from "../utils/interests.js";
import { catalogFacets, catalogSort, filtersToMatch, readCatalogFilters } from "../utils/catalogFilters.js";
import { SALES_PERIODS, SALES_STATUSES, readSalesFilters, salesReport } from "../services/sales.service.js";
import { methodLabel } from "../utils/paymentMethods.js";
import { INSTALLMENT_OPTIONS, getPaymentSettings, getShippingSettings } from "../services/settings.service.js";
import { MAX_ADDRESSES, listAddresses } from "../services/addresses.service.js";
import { checkoutShipping, orderShipping, shippingBadge } from "../utils/shippingView.js";
import { PROVINCES, SHIPPING_METHODS, ZONES, wasDispatched } from "../utils/shipping.js";
import { priceChart, priceDrop } from "../utils/priceHistory.js";
import { PERCENT_MAX, couponsPanel } from "../services/coupons.service.js";

import { LOW_STOCK, lowStockReport } from "../services/lowStock.service.js";
import { MAX_FAVORITES, favoriteIdsOf, listFavorites } from "../services/favorites.service.js";
import { CATEGORY_BANNERS, PROMO, catalogHref } from "../data/homeBanners.js";
import { WITHDRAWAL_REASON_MAX, WITHDRAWAL_WINDOW_DAYS, awaitsRefund, pendingWithdrawals, userWithdrawals, withdrawableOrders } from "../services/withdrawal.service.js";
import { errorPage, logServerError } from "../utils/errorResponses.js";
import { COMMENT_MAX, listReviews, ratingBreakdown, reviewStatus, reviewableItems } from "../services/reviews.service.js";

const categoryLabel = (value) => CATEGORY_LABELS[value] || value;

const viewsRouter = express.Router();

// Datos comunes a todas las vistas: ruta actual (para marcar el menu) y unidades en el carrito.
viewsRouter.use(async (req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.cartCount = 0;
  if (req.user?.cart) {
    try {
      const cart = await Cart.findById(req.user.cart).lean();
      res.locals.cartCount = cart ? cart.products.reduce((sum, item) => sum + item.quantity, 0) : 0;
    } catch {
      // Si falla el conteo, la pagina se muestra igual con el carrito en 0.
    }
  }
  // Productos guardados en favoritos, para marcar el corazón de cada tarjeta.
  res.locals.favoriteIds = [];
  if (req.user) {
    try {
      res.locals.favoriteIds = await favoriteIdsOf(req.user.id);
    } catch {
      // Sin la lista, los corazones se muestran vacíos y la página sale igual.
    }
  }
  // Formas de pago (cuotas sin interés) para precios, detalle y carrito. Si no se pueden leer,
  // la tienda no promete cuotas.
  try {
    res.locals.payments = await getPaymentSettings();
  } catch {
    res.locals.payments = { installments: { enabled: false, max: 3 } };
  }
  next();
});

const parsePositiveInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  if (Number.isNaN(parsed) || parsed <= 0) return fallback;
  return parsed;
};

const CATEGORIES = Product.schema.path("category").enumValues;

// Vistas: una por visitante y producto cada 24 horas. La cookie solo guarda los ids ya vistos
// (ningún dato personal). No cuentan los administradores ni los bots o vistas previas de links.
const SEEN_COOKIE = "tg_vistos";
const SEEN_MAX = 50;
const SEEN_MS = 24 * 60 * 60 * 1000;
const NOT_A_VISITOR = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram/i;

const seenProducts = (req) =>
  String(req.cookies?.[SEEN_COOKIE] ?? "")
    .split(".")
    .filter((id) => /^[a-f0-9]{24}$/.test(id))
    .slice(-SEEN_MAX);

// Un visitante real: ni alguien de la tienda revisándola ni un bot.
const isVisitor = (req) => !isStaff(req.user?.role) && !NOT_A_VISITOR.test(req.get("user-agent") || "");

const countView = async (req, res, productId) => {
  const id = String(productId);
  const seen = seenProducts(req);
  if (!isVisitor(req) || seen.includes(id)) return;
  await Product.updateOne({ _id: productId }, { $inc: { views: 1 } });
  res.cookie(SEEN_COOKIE, [...seen, id].slice(-SEEN_MAX).join("."), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SEEN_MS,
  });
};

// Falla inesperada al armar una página: queda anotada y la página muestra el mensaje.
const pageFailure = (res, error, message) => {
  logServerError(res.req, error);
  return errorPage(res, 500, message);
};

// Árbol del catálogo para la barra lateral: cuántos productos publicados hay por categoría,
// tipo (subcategoría) y marca, en una sola agregación.
const getCatalogTree = () =>
  Product.aggregate([
    { $match: { status: true } },
    { $group: { _id: { category: "$category", sub: "$subcategory", brand: "$brand" }, count: { $sum: 1 } } },
  ]);

// Barra lateral: todas las categorías del catálogo, agrupadas (componentes, periféricos, monitores),
// con todos sus tipos aunque todavía no tengan productos: muestra lo que vende la tienda, no solo
// lo cargado. Las marcas, en cambio, solo aparecen si tienen productos (son muchas por categoría).
// En la categoría elegida, tipo y marca funcionan como interruptores (otro toque quita el filtro)
// y conservan la búsqueda y el orden. Sus conteos salen de los filtros (respetan la búsqueda, el
// stock y los demás filtros, como los de los selectores); en las otras categorías, del total publicado.
const buildSidebar = (tree, { category, filters, facets, buildLink, withoutFilters }) => {
  const sidebarCategory = (value) => {
    const definition = CATALOG[value];
    const rows = tree.filter((row) => row._id.category === value);
    const count = rows.reduce((sum, row) => sum + row.count, 0);
    const current = value === category;
    const countWhere = (test) => rows.filter(test).reduce((sum, row) => sum + row.count, 0);
    const facetCount = (name, option, fallback) => {
      const facet = current && facets.find((item) => item.name === name);
      if (!facet) return fallback;
      return facet.options.find((item) => item.value === option)?.count ?? 0;
    };
    const linkFor = (name, option) => {
      if (!current) return buildLink({ category: value, ...withoutFilters, [name]: option });
      return buildLink({ [name]: filters[name] === option ? "" : option });
    };
    const subItem = (sub, label) => ({
      label,
      count: facetCount("sub", sub, countWhere((row) => row._id.sub === sub)),
      active: current && filters.sub === sub,
      link: linkFor("sub", sub),
    });
    const subcategories = definition.subcategories ?? {};
    // Tipos agrupados (los sockets bajo AMD e Intel): dentro del grupo el nombre va sin la marca.
    const subGroups = Object.entries(definition.subcategoryGroups ?? {}).map(([group, keys]) => ({
      label: group,
      subs: keys.map((sub) => subItem(sub, subcategories[sub].replace(new RegExp(`^${group} `), ""))),
    }));
    const subs = subGroups.length ? [] : Object.entries(subcategories).map(([sub, label]) => subItem(sub, label));
    const brands = (definition.brands ?? [])
      .map((brand) => ({ label: brand, count: facetCount("brand", brand, countWhere((row) => row._id.brand === brand)), active: current && filters.brand === brand, link: linkFor("brand", brand) }))
      .filter((brand) => brand.count > 0 || brand.active)
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "es"));
    return {
      value,
      label: categoryLabel(value),
      count,
      current,
      link: buildLink({ category: value, ...withoutFilters }),
      subs,
      subGroups,
      brands,
    };
  };
  return Object.entries(GROUPS)
    .map(([group, label]) => ({
      label,
      categories: CATEGORIES.filter((value) => CATALOG[value]?.group === group).map(sidebarCategory),
    }))
    .filter((group) => group.categories.length);
};

// Solo se muestran en el inicio productos publicados con stock.
const forSale = () => ({ status: true, stock: mongoose.trusted({ $gt: 0 }) });

// Imagen grande del inicio: el que eligió el administrador; si no hay, el más visto;
// si todavía nadie vio nada, el más caro.
const pickHero = async () =>
  (await Product.findOne({ ...forSale(), featured: true }).lean()) ||
  (await Product.findOne({ ...forSale(), views: mongoose.trusted({ $gt: 0 }) }).sort({ views: -1, price: -1 }).lean()) ||
  (await Product.findOne(forSale()).sort({ price: -1 }).lean());

// "Porque viste Teclados": productos a la venta de la categoría que más mira el visitante,
// primero los de sus marcas más vistas y después los más vistos por todos.
const RECOMMENDED = 4;
const pickRecommended = async (interest, excludeId) => {
  if (!interest) return null;
  const candidates = await Product.find({
    ...forSale(),
    category: interest.category,
    ...(excludeId ? { _id: mongoose.trusted({ $ne: excludeId }) } : {}),
  })
    .sort({ views: -1, price: -1 })
    .limit(24)
    .lean();
  if (!candidates.length) return null;
  const products = candidates
    .map((product, index) => ({ product, brandScore: interest.brands.get(product.brand) ?? 0, index }))
    .sort((a, b) => b.brandScore - a.brandScore || a.index - b.index)
    .slice(0, RECOMMENDED)
    .map(({ product }) => product);
  return { category: interest.category, products };
};

// "Bajaron de precio": productos a la venta con una baja real según priceDrop (el precio
// anterior rigió una semana o más y la baja fue en el último mes), la mayor baja primero.
// Solo se miran los que tienen al menos dos precios en el historial.
const DEALS_MAX = 10;
// Con menos productos la cinta se vería cortada: se muestran quietos, en una fila.
const DEALS_TO_ANIMATE = 4;
const pickPriceDrops = async (now = new Date()) => {
  const candidates = await Product.find({ ...forSale(), "priceHistory.1": mongoose.trusted({ $exists: true }) })
    .select("title thumbnail price priceHistory")
    .sort({ updatedAt: -1 })
    .limit(60)
    .lean();
  const items = candidates
    .map((product) => ({ ...product, drop: priceDrop(product, now) }))
    .filter((product) => product.drop)
    .sort((a, b) => b.drop.percent - a.drop.percent)
    .slice(0, DEALS_MAX);
  // Unos 6 s por producto: la cinta va a la misma velocidad tenga 4 o 10.
  return { items, animated: items.length >= DEALS_TO_ANIMATE, duration: Math.max(24, items.length * 6) };
};

// Banners del inicio (src/data/homeBanners.js): una sola agregación cuenta los productos
// publicados por categoría y tipo y toma la foto del más caro de cada grupo.
const homeBanners = async () => {
  const categories = [...new Set([...CATEGORY_BANNERS.map((banner) => banner.category), ...PROMO.imageCategories])];
  const rows = await Product.aggregate([
    { $match: { status: true, category: { $in: categories } } },
    { $sort: { price: -1 } },
    { $group: { _id: { category: "$category", sub: "$subcategory" }, count: { $sum: 1 }, thumbnail: { $first: "$thumbnail" }, price: { $first: "$price" } } },
    { $sort: { price: -1 } },
  ]);
  const banners = CATEGORY_BANNERS.map((banner) => {
    const groups = rows.filter((row) => row._id.category === banner.category && (!banner.sub || row._id.sub === banner.sub));
    return { ...banner, href: catalogHref(banner), count: groups.reduce((sum, row) => sum + row.count, 0), thumbnail: groups[0]?.thumbnail };
  }).filter((banner) => banner.count > 0);
  const images = PROMO.imageCategories.map((category) => rows.find((row) => row._id.category === category)?.thumbnail).filter(Boolean);
  return { banners, promo: { ...PROMO, href: catalogHref(PROMO.cta), images } };
};

viewsRouter.get("/", async (req, res) => {
  try {
    const hero = await pickHero();
    // Destacados: el de la imagen grande primero y después los más vistos. Son cinco: rotan en
    // la imagen grande y pasan en la cinta.
    const [others, recommended, { banners, promo }, deals] = await Promise.all([
      Product.find({ ...forSale(), ...(hero ? { _id: mongoose.trusted({ $ne: hero._id }) } : {}) })
        .sort({ views: -1, price: -1 })
        .limit(hero ? 4 : 5)
        .lean(),
      pickRecommended(topInterest(readInterests(req)), hero?._id),
      homeBanners(),
      pickPriceDrops(),
    ]);
    const featured = hero ? [hero, ...others] : others;
    return res.render("index", {
      hero,
      featured,
      banners,
      promo,
      deals,
      // Recién borrados los intereses, la cookie vieja todavía viaja en esta petición.
      recommended: req.query.olvidado === "1" ? null : recommended,
      forgotten: req.query.olvidado === "1",
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar la página de inicio");
  }
});

const PAGE_SIZE_OPTIONS = [8, 12, 24];

viewsRouter.get("/products", async (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q).trim().slice(0, 60) : "";
    const category = CATEGORIES.includes(req.query.category) ? req.query.category : "";
    const order = catalogSort(req.query.sort);
    const sort = order ? req.query.sort : "";
    const available = req.query.available === "1";
    const limit = PAGE_SIZE_OPTIONS.includes(Number(req.query.limit)) ? Number(req.query.limit) : 12;
    const page = parsePositiveInt(req.query.page, 1);
    // Entrar a una categoría también cuenta como interés (solo la primera página).
    if (category && page === 1 && isVisitor(req)) recordInterest(req, res, { category });

    const filters = readCatalogFilters(req.query, category);

    // Base: lo que no es un filtro de la ficha (búsqueda, categoría, stock). Los filtros se
    // suman aparte porque los conteos de cada uno se calculan sin su propio filtro.
    const base = { status: true };
    if (category) base.category = category;
    if (available) base.stock = mongoose.trusted({ $gt: 0 });
    if (q) {
      // Sin distinguir acentos: "raton" encuentra "Ratón".
      const pattern = mongoose.trusted({ $regex: accentInsensitiveRegex(q), $options: "i" });
      base.$or = [{ title: pattern }, { description: pattern }];
    }
    const filter = { ...base, ...filtersToMatch(filters, category) };

    const options = { limit, page, lean: true };
    if (order) options.sort = order;

    const [data, tree, facets] = await Promise.all([
      Product.paginate(filter, options),
      getCatalogTree(),
      catalogFacets(Product, base, filters, category),
    ]);

    // Arma los links conservando los filtros actuales y cambiando solo lo indicado.
    const buildLink = (overrides) => {
      const params = new URLSearchParams();
      const values = { q, category, ...filters, sort, available: available ? "1" : "", limit: limit === 12 ? "" : limit, page: "", ...overrides };
      for (const [key, value] of Object.entries(values)) if (value) params.set(key, value);
      const query = params.toString();
      return `/products${query ? `?${query}` : ""}`;
    };

    const pages = Array.from({ length: data.totalPages }, (_, i) => ({
      number: i + 1,
      link: buildLink({ page: i + 1 }),
      active: i + 1 === data.page,
    }));

    // Al cambiar de categoría se quitan los filtros: la marca o el socket de una categoría
    // no tienen sentido en otra.
    const withoutFilters = Object.fromEntries(Object.keys(filters).map((name) => [name, ""]));
    const sideFilterNames = category ? ["sub", "brand"] : ["sub"];
    const activeFilters = facets
      .filter((facet) => facet.selected)
      .map((facet) => ({ label: `${facet.label}: ${facet.selected.label}`, link: buildLink({ [facet.name]: "" }) }));

    return res.render("home", {
      title: category ? categoryLabel(category) : "Productos",
      products: data.docs,
      totalDocs: data.totalDocs,
      pages,
      showPagination: data.totalPages > 1,
      prevLink: data.hasPrevPage ? buildLink({ page: data.prevPage }) : null,
      nextLink: data.hasNextPage ? buildLink({ page: data.nextPage }) : null,
      sidebar: buildSidebar(tree, { category, filters, facets, buildLink, withoutFilters }),
      allProducts: { link: buildLink({ category: "", ...withoutFilters }), count: tree.reduce((sum, row) => sum + row.count, 0), active: !category },
      // Dentro de una categoría, tipo y marca están en la barra lateral y los selectores son de la
      // ficha técnica. Sin categoría, la marca queda como selector para todo el catálogo.
      facets: facets.filter((facet) => facet.offerable && !sideFilterNames.includes(facet.name)),
      // Tipo y marca elegidos en la barra lateral viajan con la búsqueda y el orden.
      hiddenFilters: sideFilterNames.filter((name) => filters[name]).map((name) => ({ name, value: filters[name] })),
      hasSideFilters: Boolean(filters.sub || filters.brand),
      // Categoría del catálogo que todavía no tiene productos publicados: la vista lo dice.
      categoryEmpty: Boolean(category) && !tree.some((row) => row._id.category === category),
      activeFilters,
      q,
      category,
      sort,
      // Los puntuados van primero: si el primero no tiene reseñas, ninguno de la lista tiene.
      noRatings: sort === "rating" && data.page === 1 && data.docs.length > 0 && !data.docs[0].ratingCount,
      available,
      limit,
      pageSizes: PAGE_SIZE_OPTIONS.map((value) => ({ value, selected: value === limit })),
      hasFilters: Boolean(q || category || sort || available || activeFilters.length),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar los productos");
  }
});
// Qué significa cada puntaje, en el orden en que se eligen las estrellas.
const RATING_LABELS = ["Muy malo", "Malo", "Regular", "Bueno", "Muy bueno"].map((label, index) => ({ value: index + 1, label }));

// Números de página de las reseñas, con anterior y siguiente. Con muchas, solo las cercanas.
const reviewPages = (productId, { page, totalPages }) => {
  if (totalPages < 2) return null;
  const link = (number) => `/products/${productId}?resenas=${number}#resenas`;
  const first = Math.max(1, Math.min(page - 1, totalPages - 2));
  const near = [first, first + 1, first + 2].filter((number) => number <= totalPages);
  return [
    ...(page > 1 ? [{ link: link(page - 1), label: "Reseñas anteriores", symbol: "←" }] : []),
    ...near.map((number) => ({ link: link(number), number, active: number === page })),
    ...(page < totalPages ? [{ link: link(page + 1), label: "Reseñas siguientes", symbol: "→" }] : []),
  ];
};

const productReviews = async (req, productId) => {
  const [list, breakdown, status] = await Promise.all([
    listReviews({ productId, page: req.query.resenas, viewerId: req.user?.id, withHidden: isAdminRole(req.user?.role) }),
    ratingBreakdown(productId),
    reviewStatus({ user: req.user, productId }),
  ]);
  return { list: list.reviews, pages: reviewPages(productId, list), breakdown, status, ratings: RATING_LABELS, commentMax: COMMENT_MAX };
};

viewsRouter.get("/products/:pid", async (req, res) => {
  try {
    const pid = req.params.pid;
    if (!mongoose.Types.ObjectId.isValid(pid)) {
      return errorPage(res, 404, "Ese producto no existe");
    }

    const product = await Product.findOne({ _id: pid, status: true }).lean();
    if (!product) return errorPage(res, 404, "Ese producto no existe o ya no está a la venta");
    await countView(req, res, product._id);
    if (isVisitor(req)) recordInterest(req, res, { category: product.category, brand: product.brand });

    const [related, reviews] = await Promise.all([
      Product.find({ category: product.category, status: true, _id: mongoose.trusted({ $ne: product._id }) }).limit(4).lean(),
      productReviews(req, product._id),
    ]);

    // Ficha técnica en secciones, solo con los datos cargados.
    const specs = specSheet(product.category, product.specs);
    const now = new Date();
    return res.render("productDetail", {
      title: product.title,
      product,
      related,
      reviews,
      specs,
      drop: priceDrop(product, now),
      chart: priceChart(product, now),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar este producto");
  }
});

// "Olvidar lo que miré": borra la cookie de intereses y vuelve al inicio.
// Es POST para que un link o una imagen de otro sitio no pueda dispararlo.
viewsRouter.post("/intereses/olvidar", (_req, res) => {
  clearInterests(res);
  return res.redirect(303, "/?olvidado=1");
});

viewsRouter.get("/detail/:pid",(req, res) => res.redirect(301, `/products/${req.params.pid}`));

// El carrito que se muestra es siempre el del usuario logueado.
viewsRouter.get("/cart", requireAuth, async (req, res) => {
  try {
    const cart = req.user.cart
      ? await Cart.findById(req.user.cart).populate("products.product", "-__v -createdAt -updatedAt").lean()
      : null;

    // Si un producto se borro del catalogo, se descarta de la vista.
    const items = (cart?.products || [])
      .filter((item) => item.product)
      .map((item) => ({ ...item, subtotal: item.product.price * item.quantity }));

    return res.render("cart", {
      title: "Mi carrito",
      cartId: cart?._id.toString(),
      items,
      totalAmount: items.reduce((acc, item) => acc + item.subtotal, 0),
      totalItems: items.reduce((acc, item) => acc + item.quantity, 0),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar el carrito");
  }
});

// Por qué un producto del carrito no se puede comprar, o null si está todo bien.
const purchaseProblem = ({ product, quantity }) => {
  if (!product.status) return "Ya no está a la venta";
  if (product.stock === 0) return "Sin stock";
  if (quantity > product.stock) return `Solo quedan ${product.stock}`;
  return null;
};

// Revisión antes de confirmar: los datos salen del carrito guardado, no del navegador.
viewsRouter.get("/checkout", requireAuth, async (req, res) => {
  try {
    const cart = req.user.cart
      ? await Cart.findById(req.user.cart).populate("products.product", "-__v -createdAt -updatedAt").lean()
      : null;
    const products = cart?.products || [];
    const items = products
      .filter((item) => item.product)
      .map((item) => ({ ...item, subtotal: item.product.price * item.quantity, problem: purchaseProblem(item) }));

    if (items.length === 0) return res.redirect("/cart");

    const subtotal = items.reduce((acc, item) => acc + item.subtotal, 0);
    // La última compra con envío propone la forma de entrega y, sin direcciones guardadas, los datos.
    const [settings, bank, addresses, last] = await Promise.all([
      getShippingSettings(),
      getBankSettings(),
      listAddresses(req.user.id),
      Order.findOne({ user: req.user.id, shipping: mongoose.trusted({ $ne: null }) }, { shipping: 1 }).sort({ createdAt: -1 }).lean(),
    ]);

    return res.render("checkout", {
      title: "Revisa tu compra",
      items,
      totalAmount: subtotal,
      totalItems: items.reduce((acc, item) => acc + item.quantity, 0),
      shipping: checkoutShipping({ settings, subtotal, last: last?.shipping, addresses }),
      canSaveAddress: addresses.length < MAX_ADDRESSES,
      canConfirm: items.length === products.length && items.every((item) => !item.problem),
      // Formas de pago: Mercado Pago siempre; transferencia si el administrador la activó.
      transferAvailable: bank.enabled,
      transferHours: TRANSFER_HOURS,
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar tu compra");
  }
});

// Mis favoritos: los productos guardados, cuánto cambió su precio y los avisos de cada uno.
viewsRouter.get("/favoritos", requireAuth, async (req, res) => {
  try {
    const favorites = await listFavorites(req.user.id);
    return res.render("favorites", {
      title: "Mis favoritos",
      favorites,
      maxFavorites: MAX_FAVORITES,
      emailVerified: req.user.emailVerified,
    });
  } catch (error) {
    return pageFailure(res, error, "No pudimos mostrar tus favoritos. Probá de nuevo en un rato");
  }
});

viewsRouter.get("/orders", requireAuth, async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user.id }).sort({ createdAt: -1 }).limit(ORDERS_LIMIT).lean();
    return res.render("orders", {
      title: "Mis compras",
      orders: orders.map((order) => ({
        ...order,
        units: order.items.reduce((acc, item) => acc + item.quantity, 0),
        state: paymentState(order),
        shippingState: shippingBadge(order),
      })),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar tus compras");
  }
});

// Estado de una compra para mostrar: etiqueta, estilo del badge y mensaje.
const deadlineFormat = new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });
const transferExpired = (order) => order.status === "pendiente" && order.payment?.provider === "transferencia"
  && Boolean(order.transfer?.deadline) && new Date(order.transfer.deadline) <= new Date();
const paymentState = (order) => {
  const byTransfer = order.payment?.provider === "transferencia";
  if (!order.status) return { label: "Demostración", badge: "", message: "Compra hecha antes de los pagos: no tuvo cobro." };
  if (order.status === "pagada") return { label: "Pagada", badge: "badge--ok", message: byTransfer ? "Confirmamos tu transferencia." : "Mercado Pago aprobó el pago." };
  if (order.status === "por-confirmar") {
    return { label: "Esperando confirmación", badge: "badge--warn", message: "Recibimos tu comprobante. Lo revisamos contra la cuenta y te avisamos por email cuando confirmemos el pago." };
  }
  if (order.status === "cancelada") {
    const why = order.cancelReason === "vencida"
      ? (byTransfer ? "Venció el plazo sin comprobante de la transferencia" : `Venció sin pagarse (la reserva dura ${ORDER_TTL_MINUTES / 60} horas)`)
      : order.withdrawal?.code && ["arrepentimiento", "pago refunded"].includes(order.cancelReason) ? "Se canceló por el arrepentimiento" : "Mercado Pago canceló o reintegró el pago";
    return { label: "Cancelada", badge: "badge--out", message: `${why}: los productos volvieron al stock.` };
  }
  if (byTransfer) {
    const until = order.transfer?.deadline ? deadlineFormat.format(new Date(order.transfer.deadline)) : "";
    // Vencido el plazo, la compra sigue "pendiente" hasta el próximo barrido (cada 10 minutos):
    // ya no se puede mandar el comprobante, así que no se invita a transferir.
    if (transferExpired(order)) {
      return { label: "Plazo vencido", badge: "badge--out", message: `Venció el plazo para mandar el comprobante (${until}) y la compra se va a cancelar. Si ya transferiste, escribinos.` };
    }
    if (order.transfer?.rejectReason) {
      return { label: "Falta un dato", badge: "badge--out", message: `No pudimos confirmar tu transferencia: ${order.transfer.rejectReason}. Mandanos otro comprobante antes del ${until}.` };
    }
    return { label: "Esperando tu transferencia", badge: "badge--warn", message: `Reservamos tus productos hasta el ${until}. Transferí el total y mandanos el comprobante.` };
  }
  if (order.payment?.status === "rejected") return { label: "Pago rechazado", badge: "badge--out", message: "Mercado Pago rechazó el pago. Puedes intentarlo de nuevo con otro medio." };
  if (["pending", "in_process", "authorized"].includes(order.payment?.status)) {
    return { label: "Pago en proceso", badge: "badge--warn", message: "Mercado Pago todavía está procesando el pago. Te avisamos acá cuando se acredite." };
  }
  return { label: "Pendiente de pago", badge: "badge--warn", message: `Reservamos tus productos por ${ORDER_TTL_MINUTES / 60} horas. Falta pagar la compra.` };
};

// El mismo estado contado para ventas o el administrador cuando miran una compra ajena.
const staffPaymentState = (order) => {
  const state = paymentState(order);
  if (order.payment?.provider !== "transferencia") return state;
  if (order.status === "por-confirmar") return { ...state, message: "El comprador mandó el comprobante. Confirmalo cuando veas la plata acreditada en la cuenta." };
  if (order.status === "pagada") return { ...state, message: "Transferencia confirmada." };
  if (order.status === "pendiente") {
    const until = deadlineFormat.format(new Date(order.transfer.deadline));
    if (transferExpired(order)) return { ...state, message: `Venció el plazo sin comprobante (${until}): la compra se cancela sola en unos minutos.` };
    return { ...state, message: `Esperando que el comprador transfiera y mande el comprobante (plazo: ${until}).` };
  }
  return state;
};

// Vuelta desde Mercado Pago. De la URL solo se toma el id del pago; el estado se consulta a
// la API y se guarda en la orden. Después se redirige al detalle, así recargar no repite nada.
viewsRouter.get("/orders/:oid/pago", requireAuth, async (req, res) => {
  try {
    const paymentId = typeof req.query.payment_id === "string" ? req.query.payment_id : "";
    const order = await confirmPayment({ orderId: req.params.oid, userId: req.user.id, paymentId });
    return res.redirect(303, `/orders/${order._id}?pago=1`);
  } catch (error) {
    if (error instanceof PaymentError) return errorPage(res, error.status, error.message);
    return pageFailure(res, error, "No pudimos confirmar el pago. Revisa tu compra en unos minutos");
  }
});

viewsRouter.get("/orders/:oid", requireAuth, async (req, res) => {
  try {
    const { oid } = req.params;
    const order = mongoose.Types.ObjectId.isValid(oid) ? await Order.findById(oid).lean() : null;
    const staff = isStaff(req.user.role);
    const canSee = order && (staff || order.user.toString() === req.user.id);
    if (!canSee) return errorPage(res, 404, "Esa compra no existe");

    const shipping = orderShipping(order, await getShippingSettings());
    const byTransfer = order.payment?.provider === "transferencia";
    const isOwner = order.user.toString() === req.user.id;
    const transfer = byTransfer && order.transfer ? {
      bank: { ...order.transfer.bank, cuit: formatCuit(order.transfer.bank.cuit) },
      operationNumber: order.transfer.operationNumber,
      receipts: order.transfer.receipts.map((item, index) => ({
        url: `/orders/${order._id}/comprobantes/${item.receipt}`,
        label: `Comprobante ${index + 1} (${EXTENSIONS[item.contentType]?.toUpperCase() ?? "archivo"}, ${Math.max(1, Math.round(item.size / 1024))} KB)`,
        isPdf: item.contentType === "application/pdf",
        uploadedAt: item.uploadedAt,
      })),
      // El comprador manda el comprobante mientras la compra espera el pago y no venció. Con el
      // tope de archivos alcanzado todavía puede mandar el número de operación.
      canSubmit: isOwner && order.status === "pendiente" && !transferExpired(order),
      canUpload: order.transfer.receipts.length < MAX_RECEIPTS_PER_ORDER,
      maxFiles: Math.max(0, Math.min(MAX_RECEIPTS_PER_SUBMIT, MAX_RECEIPTS_PER_ORDER - order.transfer.receipts.length)),
      maxReceipts: MAX_RECEIPTS_PER_ORDER,
      // Los datos para transferir, solo mientras se puede pagar.
      showBank: order.status === "pendiente" && !transferExpired(order),
      // Revisión: ventas o el administrador, con el comprobante esperando.
      canReview: staff && order.status === "por-confirmar",
      // La cuenta que vio el comprador al comprar: quien revisa sabe dónde buscar la plata,
      // aunque después hayan cambiado los datos de la tienda.
      showReviewBank: staff && order.status === "por-confirmar",
      // Identifica el envío que se está revisando: si el comprador manda otro, la revisión vieja no vale.
      submittedAt: staff ? order.transfer.submittedAt : null,
      // Las coincidencias con otras compras se calculan al mirar, no solo al recibir.
      duplicates: staff ? await currentDuplicates(order) : [],
      reviewedByEmail: staff ? order.transfer.reviewedByEmail : null,
      reviewedAt: order.transfer.reviewedAt,
    } : null;
    // Arrepentimiento: en qué está la devolución. Quién la registró lo ve solo la tienda.
    const withdrawal = order.withdrawal?.code ? {
      ...order.withdrawal,
      refund: order.withdrawal.refund ? { ...order.withdrawal.refund, byEmail: staff ? order.withdrawal.refund.byEmail : null } : null,
      pending: awaitsRefund(order),
      unconfirmed: order.status === "cancelada",
      dispatched: wasDispatched(order),
    } : null;
    // Con la compra recibida, el comprador puede opinar de los productos que siguen a la venta.
    const reviewable = isOwner && !staff ? await reviewableItems(order) : [];
    const reviewLabels = new Map(reviewable.map((item) => [String(item.product), item.reviewed ? "Ver tu reseña" : "Dejar una reseña"]));
    return res.render("orderDetail", {
      title: `Compra ${order.code}`,
      order,
      shipping,
      // Acciones de ventas y despacho sobre el envío, según el estado y la forma de entrega.
      shippingActions: staff && shipping && order.status === "pagada" && !order.withdrawal?.code ? {
        dispatch: shipping.status === "preparando" && shipping.kind !== "retiro",
        ready: shipping.status === "preparando" && shipping.kind === "retiro",
        deliver: ["despachado", "listo-para-retirar"].includes(shipping.status),
      } : null,
      items: order.items.map((item) => ({ ...item, subtotal: item.price * item.quantity, review: reviewLabels.get(String(item.product)) ?? null })),
      justPlaced: req.query.nueva === "1",
      isOwner,
      staff,
      byTransfer,
      withdrawal,
      unusedPayments: (order.unusedPayments ?? []).map((unused) => ({
        ...unused,
        pending: unused.status === "por-reintegrar",
        duplicated: unused.reason === "pago-duplicado",
      })),
      // El aviso sale del estado guardado, nunca de lo que diga la URL.
      paymentState: isOwner ? paymentState(order) : staffPaymentState(order),
      justReturned: req.query.pago === "1",
      canPay: order.status === "pendiente" && !byTransfer && paymentsConfigured(),
      transfer,
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta compra");
  }
});

// Comprobante de una transferencia: lo ven quien compró, ventas y el administrador.
// Las imágenes se muestran; los PDF se descargan (el visor de PDF del navegador no corre con la
// política de contenido cerrada). Nunca se guardan en caché.
viewsRouter.get("/orders/:oid/comprobantes/:rid", requireAuth, async (req, res) => {
  try {
    const found = await findReceipt({ orderId: req.params.oid, receiptId: req.params.rid, user: req.user, staff: isStaff(req.user.role) });
    if (found.status === 404) return errorPage(res, 404, "Ese comprobante no existe");
    if (found.status === 410) return errorPage(res, 410, "El comprobante se borró: se guardan 90 días después de cerrar la compra");
    const { receipt, name } = found;
    const isPdf = receipt.contentType === "application/pdf";
    // Con lean(), el archivo llega como Binary de BSON: su .buffer es el Buffer de Node.
    const body = Buffer.isBuffer(receipt.data) ? receipt.data : Buffer.from(receipt.data.buffer);
    res.set({
      "Content-Type": receipt.contentType,
      "Content-Length": String(body.length),
      "Content-Disposition": `${isPdf ? "attachment" : "inline"}; filename="${name}.${EXTENSIONS[receipt.contentType]}"`,
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cross-Origin-Resource-Policy": "same-origin",
    });
    return res.send(body);
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar el comprobante");
  }
});

// Confirmar un cambio de datos bancarios con el link del email: muestra los datos nuevos y un
// botón. Abrir el link no cambia nada (un GET nunca modifica datos); el botón hace el POST.
viewsRouter.get("/admin/datos-bancarios/confirmar", requireAdmin, async (req, res) => {
  try {
    const pending = await findPendingChange({ token: req.query.token, actorId: req.user.id });
    const current = (await getBankSettings()).account;
    return res.render("bankConfirm", {
      title: "Confirmar datos bancarios",
      token: pending ? String(req.query.token) : null,
      data: pending ? { ...pending.data, cuit: formatCuit(pending.data.cuit) } : null,
      current: current ? { ...current, cuit: formatCuit(current.cuit) } : null,
      requestedAt: pending?.createdAt ?? null,
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta página");
  }
});

// Panel de ventas: resumen del período, lo más vendido y las compras de todos los clientes.
viewsRouter.get("/admin/ventas", requireStaff, async (req, res) => {
  try {
    const filters = readSalesFilters(req.query);
    const [{ summary, orders, total, page, totalPages }, transfers, refunds, withdrawals] = await Promise.all([salesReport(filters), transferQueue(), refundQueue(), pendingWithdrawals()]);
    // Los links de página conservan los filtros; los valores ya están validados.
    const pageLink = (number) => {
      const params = new URLSearchParams({ periodo: filters.period });
      if (filters.status) params.set("estado", filters.status);
      if (filters.q) params.set("q", filters.q);
      if (number > 1) params.set("page", String(number));
      return `/admin/ventas?${params}`;
    };
    return res.render("adminSales", {
      title: "Ventas",
      // Pagos aprobados que ninguna compra usó: hay que devolverlos desde Mercado Pago.
      refunds,
      // Compras con el arrepentimiento pedido y la devolución sin resolver.
      withdrawals,
      // Transferencias con el comprobante esperando que alguien confirme el pago.
      transfers: transfers.map((order) => ({
        ...order,
        customer: order.user ? `${order.user.first_name} ${order.user.last_name}` : "Cuenta borrada",
        hasDuplicates: Boolean(order.transfer?.duplicates?.length),
      })),
      filters,
      periods: SALES_PERIODS,
      statuses: SALES_STATUSES,
      periodLabel: SALES_PERIODS.find((period) => period.value === filters.period).label.toLowerCase(),
      hasFilters: Boolean(filters.status || filters.q || filters.period !== "30d"),
      summary,
      total,
      page,
      totalPages,
      prevLink: page > 1 ? pageLink(page - 1) : null,
      nextLink: page < totalPages ? pageLink(page + 1) : null,
      orders: orders.map((order) => ({
        ...order,
        customer: order.user ? { name: `${order.user.first_name} ${order.user.last_name}`, email: order.user.email } : null,
        units: order.items.reduce((acc, item) => acc + item.quantity, 0),
        state: paymentState(order),
        shippingState: shippingBadge(order),
        method: methodLabel(order.payment?.method),
      })),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar las ventas");
  }
});

// Panel de envíos: compras pagadas por despachar o en camino, y las tarifas de cada forma de entrega.
const SHIPPING_QUEUE_LIMIT = 50;
const SHIPPING_QUEUES = [
  { status: "preparando", title: "Para preparar y despachar", empty: "No hay compras pagadas esperando el despacho." },
  { status: "listo-para-retirar", title: "Listas para retirar", empty: "Nadie tiene una compra esperando en el local." },
  { status: "despachado", title: "En camino", empty: "No hay envíos en camino." },
];
viewsRouter.get("/admin/envios", requireStaff, async (req, res) => {
  try {
    const [settings, ...queues] = await Promise.all([
      getShippingSettings(),
      ...SHIPPING_QUEUES.map(({ status }) =>
        Order.find({ status: "pagada", "shipping.status": status, "withdrawal.code": null })
          .sort({ createdAt: 1 })
          .limit(SHIPPING_QUEUE_LIMIT)
          .populate("user", "first_name last_name email")
          .lean()),
    ]);
    return res.render("adminShipping", {
      title: "Envíos",
      queues: SHIPPING_QUEUES.map((queue, index) => ({
        ...queue,
        orders: queues[index].map((order) => ({
          ...order,
          customer: order.user ? `${order.user.first_name} ${order.user.last_name}` : "Cuenta borrada",
          destination: orderShipping(order, settings).address || "Retiro en el local",
        })),
        full: queues[index].length === SHIPPING_QUEUE_LIMIT,
      })),
      settings,
      zones: ZONES,
      methods: SHIPPING_METHODS.map((method) => ({
        ...method,
        enabled: settings.methods[method.id].enabled,
        rates: method.kind === "retiro" ? null : ZONES.map((zone) => ({ ...zone, value: settings.methods[method.id].rates[zone.id] })),
      })),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar los envíos");
  }
});

const authPage = (view, title) => (req, res) => {
  const next = safeNext(req.query.next, "/products");
  if (req.user) return res.redirect(next);
  // El registro muestra la lista de requisitos de la contraseña desde el primer momento.
  return res.render(view, { title, next, passwordRules: passwordChecks("").map(({ id, label }) => ({ id, label })) });
};

viewsRouter.get("/login", authPage("login", "Ingresar"));
viewsRouter.get("/register", authPage("register", "Crear cuenta"));

// Preguntas frecuentes. El texto para el buscador se arma acá, sin tildes ni mayúsculas.
const searchable = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Botón de arrepentimiento: público (se llega desde la franja de arriba y el pie de página);
// con sesión muestra las compras que se pueden revocar y los trámites ya pedidos.
viewsRouter.get("/arrepentimiento", async (req, res) => {
  try {
    const [orders, done] = req.user ? await Promise.all([withdrawableOrders(req.user.id), userWithdrawals(req.user.id)]) : [[], []];
    return res.render("withdrawal", {
      title: "Botón de arrepentimiento",
      orders,
      done,
      windowDays: WITHDRAWAL_WINDOW_DAYS,
      reasonMax: WITHDRAWAL_REASON_MAX,
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar el botón de arrepentimiento");
  }
});

viewsRouter.get("/terminos", (_req, res) => res.render("terms", { title: "Términos y condiciones" }));
viewsRouter.get("/garantia", (_req, res) => res.render("warranty", { title: "Garantía" }));

viewsRouter.get("/ayuda", (_req, res) => {
  const sections = buildFaq().map((section) => ({
    ...section,
    items: section.items.map((item) => ({ ...item, searchText: searchable(`${section.title} ${item.q} ${item.a.join(" ")} ${item.keywords ?? ""}`) })),
  }));
  return res.render("help", { title: "Preguntas frecuentes", sections });
});

// Mi perfil: nombre, contraseña y direcciones guardadas. Los datos salen de la base, no del token.
viewsRouter.get("/perfil", requireAuth, async (req, res) => {
  try {
    const [profile, addresses] = await Promise.all([
      User.findById(req.user.id).select("first_name last_name email").lean(),
      listAddresses(req.user.id),
    ]);
    if (!profile) return res.redirect("/login?next=/perfil");
    return res.render("profile", {
      title: "Mi perfil",
      profile,
      addresses,
      maxAddresses: MAX_ADDRESSES,
      canAddAddress: addresses.length < MAX_ADDRESSES,
      provinces: PROVINCES,
      passwordRules: passwordChecks("").map(({ id, label }) => ({ id, label })),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar tu perfil");
  }
});

// Link del email de confirmación. La página muestra el botón que confirma (un POST): abrir el
// link no alcanza, así un programa de correo que lo revisa no lo consume por su cuenta.
// no-referrer: el token está en la URL y no tiene que viajar a ningún otro sitio.
viewsRouter.get("/verificar", async (req, res) => {
  try {
    res.set("Referrer-Policy", "no-referrer");
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const pending = await findValidVerification(token);
    const owner = pending ? await User.findById(pending.user).select("email").lean() : null;
    return res.render("verify", { title: "Confirmar email", valid: Boolean(owner), token, email: owner?.email, verifyHours: VERIFY_HOURS });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta página");
  }
});

// Olvidé mi contraseña: pedir el link por email.
viewsRouter.get("/recuperar", (req, res) => res.render("forgot", { title: "Recuperar contraseña" }));

// Link del email: si el token sigue vigente, formulario para la contraseña nueva.
// no-referrer: el token está en la URL y no tiene que viajar a ningún otro sitio.
viewsRouter.get("/restablecer", async (req, res) => {
  try {
    res.set("Referrer-Policy", "no-referrer");
    const token = typeof req.query.token === "string" ? req.query.token : "";
    const pending = await findValidReset(token);
    const owner = pending ? await User.findById(pending.user).lean() : null;
    return res.render("reset", {
      title: "Crear contraseña nueva",
      valid: Boolean(owner),
      token,
      person: owner ? { email: owner.email, first_name: owner.first_name, last_name: owner.last_name } : null,
      passwordRules: passwordChecks("").map(({ id, label }) => ({ id, label })),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta página");
  }
});

// Cupones de descuento: crear, activar y desactivar.
viewsRouter.get("/admin/cupones", requireAdmin, async (req, res) => {
  try {
    return res.render("adminCoupons", { title: "Cupones de descuento", coupons: await couponsPanel(), percentMax: PERCENT_MAX });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta página");
  }
});

// Usuarios y roles: el equipo de la tienda, la búsqueda por email y los últimos cambios de rol.
viewsRouter.get("/admin/usuarios", requireAdmin, async (req, res) => {
  try {
    const panel = await usersPanel({ q: req.query.q, actorId: req.user.id });
    return res.render("adminUsers", { title: "Usuarios y roles", ...panel });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar esta página");
  }
});

// Fotos que vienen con el código: las de public/image y las del catálogo de ejemplo.
const IMAGE_FILE = /\.(png|jpe?g|webp|gif)$/i;
const factoryImages = async () => {
  const [root, products] = await Promise.all([
    readdir(path.join(__dirname, "public", "image")).catch(() => []),
    readdir(path.join(__dirname, "public", "image", "productos")).catch(() => []),
  ]);
  return [
    ...products.filter((file) => IMAGE_FILE.test(file)).map((file) => `/image/productos/${file}`),
    ...root.filter((file) => IMAGE_FILE.test(file)).map((file) => `/image/${file}`),
  ];
};
const uploadedLabel = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" });

// Panel de administracion: lista todos los productos (incluso pausados) para gestionarlos.
viewsRouter.get("/admin", requireAdmin, async (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q).trim().slice(0, 60) : "";
    const filter = q
      ? { $or: [{ title: mongoose.trusted({ $regex: escapeRegex(q), $options: "i" }) }, { code: mongoose.trusted({ $regex: escapeRegex(q), $options: "i" }) }] }
      : {};

    // Lo más visto: productos, y la suma de vistas por categoría y por marca.
    // Son totales de la tienda; no dicen nada de ningún visitante en particular.
    const viewsBy = (field) => [
      { $match: { views: mongoose.trusted({ $gt: 0 }), [field]: mongoose.trusted({ $ne: null }) } },
      { $group: { _id: `$${field}`, views: { $sum: "$views" } } },
      { $sort: { views: -1, _id: 1 } },
      { $limit: 5 },
    ];
    const [mostViewedProducts, mostViewedCategories, mostViewedBrands] = await Promise.all([
      Product.find({ views: mongoose.trusted({ $gt: 0 }) }, { title: 1, views: 1 }).sort({ views: -1, title: 1 }).limit(5).lean(),
      Product.aggregate(viewsBy("category")),
      Product.aggregate(viewsBy("brand")),
    ]);

    const [products, images, uploaded, stats] = await Promise.all([
      Product.find(filter).sort({ title: 1 }).lean(),
      factoryImages(),
      listProductImages(),
      Product.aggregate([
        {
          $group: {
            _id: null,
            total: { $sum: 1 },
            paused: { $sum: { $cond: ["$status", 0, 1] } },
            outOfStock: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
            units: { $sum: "$stock" },
            views: { $sum: "$views" },
          },
        },
      ]),
    ]);

    const [bank, history, lowStock] = await Promise.all([getBankSettings(), bankHistory(), lowStockReport()]);
    return res.render("admin", {
      lowStock,
      lowStockLimit: LOW_STOCK,
      title: "Administrar productos",
      bank: { ...bank, account: bank.account ? { ...bank.account, cuit: formatCuit(bank.account.cuit), masked: maskCbu(bank.account.cbu) } : null },
      bankHistory: history,
      installmentOptions: INSTALLMENT_OPTIONS.map((value) => ({ value, selected: value === res.locals.payments.installments.max })),
      products,
      q,
      stats: stats[0] || { total: 0, paused: 0, outOfStock: 0, units: 0, views: 0 },
      mostViewed: {
        products: mostViewedProducts,
        categories: mostViewedCategories.map((row) => ({ label: categoryLabel(row._id), views: row.views })),
        brands: mostViewedBrands.map((row) => ({ label: row._id, views: row.views })),
      },
      categories: CATEGORIES,
      // Primero las subidas desde el panel (las más nuevas arriba) y después las de fábrica.
      imageGroups: [
        {
          label: "Subidas desde el panel",
          images: uploaded.map((image) => ({
            url: image.url,
            id: image._id,
            label: `${uploadedLabel.format(new Date(image.createdAt))} · ${image.width} × ${image.height} · ${Math.max(1, Math.round(image.size / 1024))} KB${image.source?.kind === "link" ? " · de un link" : ""}`,
          })),
        },
        { label: "De fábrica", images: images.map((url) => ({ url, label: url.replace(/^\/image\//, "") })) },
      ].filter((group) => group.images.length),
    });
  } catch (error) {
    return pageFailure(res, error, "No es posible mostrar el panel");
  }
});

// Compatibilidad con los links viejos por id de carrito: siempre lleva al carrito propio.
viewsRouter.get("/carts/:cid", (_req, res) => res.redirect("/cart"));

export default viewsRouter;
