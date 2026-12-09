// Banners del inicio: cada uno lleva al catálogo con su categoría y, si corresponde, su tipo
// (por ejemplo, motherboards AM5). La foto sale de un producto publicado de ese filtro, así
// nunca promete algo que la tienda no tiene: un banner sin productos no se muestra.

// Banner grande: armar una PC por componentes. Las fotos son de estas categorías.
export const PROMO = {
  eyebrow: "Armá tu PC",
  title: "Componentes que encajan entre sí",
  text: "Procesadores y motherboards separados por socket AMD e Intel, memorias por tipo y fuentes por potencia: elegí cada pieza sabiendo con qué es compatible.",
  cta: { label: "Empezar por el procesador", category: "procesadores" },
  imageCategories: ["placas-de-video", "gabinetes", "procesadores"],
};

// "Explorá nuestras categorías": el primero se muestra grande.
export const CATEGORY_BANNERS = [
  { label: "Placas de video", category: "placas-de-video" },
  { label: "Motherboards AM5", category: "motherboards", sub: "am5" },
  { label: "Procesadores AM4", category: "procesadores", sub: "am4" },
  { label: "Memorias DDR5", category: "memorias-ram", sub: "ddr5" },
  { label: "SSD M.2", category: "almacenamiento", sub: "ssd-m2" },
  { label: "Fuentes modulares", category: "fuentes", sub: "modulares" },
  { label: "Watercooling", category: "refrigeracion", sub: "watercooling" },
  { label: "Monitores gamer", category: "monitores", sub: "gaming" },
  { label: "Teclados mecánicos", category: "teclados", sub: "mecanicos" },
  { label: "Mouse inalámbricos", category: "mouse", sub: "inalambricos" },
];

export const catalogHref = ({ category, sub }) => {
  const params = new URLSearchParams({ category });
  if (sub) params.set("sub", sub);
  return `/products?${params}`;
};
