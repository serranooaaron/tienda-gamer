// Escapa caracteres especiales para usar texto del usuario dentro de un $regex de MongoDB.
// Sin esto, una busqueda como "(a+)+$" podria colgar la base (ReDoS) o alterar el filtro.
export const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Letras que el buscador iguala con sus versiones acentuadas (y la eñe con la n).
const ACCENT_CLASSES = {
  a: "aáàâäãAÁÀÂÄÃ",
  e: "eéèêëEÉÈÊË",
  i: "iíìîïIÍÌÎÏ",
  o: "oóòôöõOÓÒÔÖÕ",
  u: "uúùûüUÚÙÛÜ",
  n: "nñNÑ",
  c: "cçCÇ",
};

// Patrón para buscar sin distinguir acentos: "microfono", "Micrófono" y "MICRÓFONO" encuentran
// "Micrófono". Se quitan las marcas del texto buscado, se escapa, y cada vocal, n o c pasa a una
// clase de caracteres. Solo agrega clases, sin cuantificadores: no abre la puerta a un ReDoS.
export const accentInsensitiveRegex = (value) => escapeRegex(
  String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(),
).replace(/[aeiounc]/g, (letter) => `[${ACCENT_CLASSES[letter]}]`);

// Texto sin acentos y en minúsculas, para comparar en JavaScript.
export const foldAccents = (value) => String(value).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
