// API del asistente de compra (la burbuja de ayuda). Es guiado y sin IA: responde con las
// preguntas frecuentes y busca productos con opciones cerradas (categoría, presupuesto, marca).
// Todo lo que llega por la URL se valida contra el catálogo; lo que no vale se ignora.
import express from "express";
import mongoose from "mongoose";
import Product from "../models/product.model.js";
import { CATEGORIES } from "../../public/js/catalogSchema.js";
import { buildFaq } from "../data/faq.js";
import { serverError } from "../utils/errorResponses.js";

const assistantRouter = express.Router();
const RESULTS = 3;

// Solo productos publicados con stock: el asistente no recomienda lo que no se puede comprar.
const forSale = () => ({ status: true, stock: mongoose.trusted({ $gt: 0 }) });
const validCategory = (value) => (typeof value === "string" && Object.hasOwn(CATEGORIES, value) ? value : null);

// Preguntas frecuentes en el formato del asistente: la misma fuente que /ayuda.
assistantRouter.get("/help", (_req, res) => {
  const items = buildFaq().flatMap((section) =>
    section.items.map(({ id, q, a, keywords }) => ({ id, section: section.title, q, a, keywords: keywords ?? "" })),
  );
  res.json({ status: "success", payload: items });
});

// Categorías con productos a la venta, para el primer paso de "Ayudame a elegir".
assistantRouter.get("/categories", async (_req, res) => {
  try {
    const counts = await Product.aggregate([{ $match: forSale() }, { $group: { _id: "$category", count: { $sum: 1 } } }]);
    const byCategory = new Map(counts.map((row) => [row._id, row.count]));
    const payload = Object.entries(CATEGORIES)
      .filter(([key]) => byCategory.get(key))
      .map(([key, definition]) => ({ value: key, label: definition.label, count: byCategory.get(key) }));
    res.json({ status: "success", payload });
  } catch (error) {
    serverError(res, error, "No pudimos cargar las categorías");
  }
});

// Presupuestos y marcas de una categoría. Los presupuestos se arman con los precios reales:
// el tercio más barato, los dos tercios y "sin límite", así cada opción tiene productos.
assistantRouter.get("/options", async (req, res) => {
  const category = validCategory(req.query.category);
  if (!category) return res.status(400).json({ status: "error", message: "Elige una categoría del catálogo" });
  try {
    const products = await Product.find({ ...forSale(), category }, { price: 1, brand: 1 }).sort({ price: 1 }).lean();
    const prices = products.map((product) => product.price);
    const at = (fraction) => prices[Math.min(prices.length - 1, Math.floor(prices.length * fraction))];
    const budgets = [...new Set(prices.length >= 3 ? [at(1 / 3), at(2 / 3)] : [])]
      .filter((max) => max < prices.at(-1))
      .map((max) => ({ value: max, count: prices.filter((price) => price <= max).length }));
    const brandCounts = new Map();
    for (const { brand } of products) if (brand) brandCounts.set(brand, (brandCounts.get(brand) ?? 0) + 1);
    const brands = CATEGORIES[category].brands.filter((brand) => brandCounts.has(brand)).map((brand) => ({ value: brand, count: brandCounts.get(brand) }));
    res.json({ status: "success", payload: { category, label: CATEGORIES[category].label, total: prices.length, budgets, brands } });
  } catch (error) {
    serverError(res, error, "No pudimos cargar las opciones");
  }
});

// Hasta 3 productos que cumplan lo elegido: primero los más vistos, a igualdad el más barato.
assistantRouter.get("/products", async (req, res) => {
  const category = validCategory(req.query.category);
  if (!category) return res.status(400).json({ status: "error", message: "Elige una categoría del catálogo" });
  const maxPrice = Number(req.query.maxPrice);
  const brand = typeof req.query.brand === "string" && CATEGORIES[category].brands.includes(req.query.brand) ? req.query.brand : null;
  const filter = { ...forSale(), category };
  if (Number.isFinite(maxPrice) && maxPrice > 0) filter.price = mongoose.trusted({ $lte: maxPrice });
  if (brand) filter.brand = brand;
  try {
    const [products, total] = await Promise.all([
      Product.find(filter, { title: 1, price: 1, thumbnail: 1, brand: 1, stock: 1 }).sort({ views: -1, price: 1 }).limit(RESULTS).lean(),
      Product.countDocuments(filter),
    ]);
    // Link al catálogo con los mismos filtros, para ver todos los resultados.
    const params = new URLSearchParams({ category, ...(brand ? { brand } : {}), sort: "asc" });
    res.json({
      status: "success",
      payload: {
        total,
        products: products.map(({ _id, title, price, thumbnail, brand: productBrand, stock }) => ({ id: String(_id), title, price, thumbnail, brand: productBrand, lastUnits: stock <= 3 ? stock : null })),
        catalogLink: `/products?${params}`,
      },
    });
  } catch (error) {
    serverError(res, error, "No pudimos buscar productos");
  }
});

export default assistantRouter;
