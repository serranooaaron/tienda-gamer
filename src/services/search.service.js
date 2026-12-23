// Sugerencias del buscador: mientras se escribe, productos, categorías y marcas que coinciden.
// Sin distinguir acentos ("microfono" encuentra "Micrófono") y con las palabras en cualquier
// orden ("logitech mouse" encuentra "Mouse Logitech G203").
import mongoose from "mongoose";
import Product from "../models/product.model.js";
import { CATEGORIES } from "../../public/js/catalogSchema.js";
import { accentInsensitiveRegex, foldAccents } from "../utils/regex.js";

export const SUGGEST_MIN_LENGTH = 2;
export const SUGGEST_MAX_LENGTH = 60;
export const SUGGEST_PRODUCTS = 6;
export const SUGGEST_TERMS = 3;
// Más palabras no mejoran la búsqueda y alargan la consulta.
const MAX_WORDS = 5;

export const readSuggestQuery = (value) => (typeof value === "string"
  ? value.trim().replace(/\s+/g, " ").slice(0, SUGGEST_MAX_LENGTH)
  : "");

const wordsOf = (q) => q.split(" ").filter(Boolean).slice(0, MAX_WORDS);
const matchesAll = (field, words) => ({
  $and: words.map((word) => ({ [field]: mongoose.trusted({ $regex: accentInsensitiveRegex(word), $options: "i" }) })),
});

export const suggest = async (raw) => {
  const q = readSuggestQuery(raw);
  const empty = { q, products: [], categories: [], brands: [] };
  if (q.length < SUGGEST_MIN_LENGTH) return empty;
  const words = wordsOf(q);

  const [products, brands] = await Promise.all([
    // Los más vistos primero: entre varios que coinciden, el que más gente busca.
    Product.find({ status: true, ...matchesAll("title", words) })
      .select("title price thumbnail brand category stock")
      .sort({ views: -1, _id: 1 })
      .limit(SUGGEST_PRODUCTS)
      .lean(),
    Product.distinct("brand", { status: true, ...matchesAll("brand", words) }),
  ]);

  const folded = words.map(foldAccents);
  const categories = Object.entries(CATEGORIES)
    .filter(([, category]) => folded.every((word) => foldAccents(category.label).includes(word)))
    .slice(0, SUGGEST_TERMS)
    .map(([key, category]) => ({ label: category.label, href: `/products?category=${key}` }));

  return {
    q,
    products: products.map((product) => ({
      id: String(product._id),
      title: product.title,
      price: product.price,
      thumbnail: product.thumbnail,
      brand: product.brand ?? null,
      category: CATEGORIES[product.category]?.label ?? product.category,
      available: product.stock > 0,
      href: `/products/${product._id}`,
    })),
    categories,
    brands: brands.filter(Boolean).sort((a, b) => a.localeCompare(b, "es")).slice(0, SUGGEST_TERMS)
      .map((brand) => ({ label: brand, href: `/products?q=${encodeURIComponent(brand)}` })),
  };
};
