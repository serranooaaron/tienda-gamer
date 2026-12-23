import { expect } from "chai";
import { readFileSync } from "node:fs";
import { request } from "./helpers.js";

const css = readFileSync(new URL("../public/css/styles.css", import.meta.url), "utf8");

// Variables de color de un bloque del CSS (#rrggbb).
const tokensOf = (selector) => {
  const start = css.indexOf(selector);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, name, hex]) => [name, hex.toLowerCase()]));
};
// Los colores compartidos (rellenos verdes, índigo) están en :root; el oscuro pisa los que cambian.
const shared = tokensOf(":root {");
const light = shared;
const dark = { ...shared, ...tokensOf(':root[data-theme="dark"] {') };

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
};
const mix = (color, base, amount) => `#${channels(color).map((v, i) => Math.round(v * amount + channels(base)[i] * (1 - amount)).toString(16).padStart(2, "0")).join("")}`;

// Texto: 4.5:1. Bordes de campos y foco: 3:1 (WCAG 1.4.3 y 1.4.11).
// Lo que en :root apunta a otra variable (var(--indigo)) se resuelve acá.
const resolve = (t) => ({ ...t, "on-accent": t["on-accent"] ?? t.indigo, band: t.band ?? t.indigo, "caption-bg": t["caption-bg"] ?? t.indigo });

const pairs = (t) => [
  ["texto sobre fondo", t.text, t.bg, 4.5],
  ["texto sobre tarjeta", t.text, t.surface, 4.5],
  ["texto sobre campos", t.text, t["bg-2"], 4.5],
  ["descripción sobre tarjeta", t["text-soft"], t.surface, 4.5],
  ["secundario sobre fondo", t.muted, t.bg, 4.5],
  ["secundario sobre tarjeta", t.muted, t.surface, 4.5],
  ["secundario sobre superficie 2", t.muted, t["surface-2"], 4.5],
  ["secundario sobre campos", t.muted, t["bg-2"], 4.5],
  ["acento sobre fondo", t.accent, t.bg, 4.5],
  ["acento sobre tarjeta", t.accent, t.surface, 4.5],
  ["precio y link sobre fondo", t["accent-2"], t.bg, 4.5],
  ["precio y link sobre tarjeta", t["accent-2"], t.surface, 4.5],
  ["botón principal (verde)", t["on-accent"], t.verde, 4.5],
  ["botón principal (menta)", t["on-accent"], t.menta, 4.5],
  ["franjas y pie", t["band-text"], t.band, 4.5],
  ["franjas y pie, secundario", t["band-muted"], t.band, 4.5],
  ["rótulo de categoría", t["band-text"], t["caption-bg"], 4.5],
  ["etiqueta destacado", t["on-accent"], t["warn-fill"], 4.5],
  ["etiqueta sin stock", t["flag-out-text"], t["flag-out-bg"], 4.5],
  ["badge en stock", t["ok-text"], mix(t["ok-text"], t.surface, 0.1), 4.5],
  ["badge aviso", t.warn, mix(t.warn, t.surface, 0.1), 4.5],
  ["badge sin stock", t.danger, mix(t.danger, t.surface, 0.1), 4.5],
  ["error sobre tarjeta", t.danger, t.surface, 4.5],
  ["corazón de favoritos", t.fav, t.surface, 3],
  ["borde de campo sobre tarjeta", t["border-strong"], t.surface, 3],
  ["borde de campo sobre fondo", t["border-strong"], t.bg, 3],
  ["foco sobre fondo", t.focus, t.bg, 3],
  ["foco sobre tarjeta", t.focus, t.surface, 3],
];

describe("Temas claro y oscuro de la tienda", () => {
  for (const [name, theme] of [["claro", light], ["oscuro", dark]]) {
    it(`el tema ${name} cumple el contraste mínimo en cada combinación`, () => {
      for (const [label, fg, bg, min] of pairs(resolve(theme))) {
        expect(fg, `${label}: falta la variable`).to.match(/^#/);
        expect(bg, `${label}: falta la variable`).to.match(/^#/);
        expect(contrast(fg, bg), `${label} (${fg} sobre ${bg})`).to.be.at.least(min);
      }
    });
  }

  it("usa la paleta elegida para la tienda", () => {
    expect(shared).to.include({ indigo: "#140d4f", teal: "#4ea699", verde: "#2dd881", menta: "#6fedb7" });
    // El claro va en la familia del índigo de la franja y el pie: nada de ciruela.
    expect(shared).to.not.have.property("ciruela");
    expect(css).to.not.match(/#1c0b19|28 11 25/i);
    expect(css).to.match(/--on-accent: var\(--indigo\);/).and.match(/--caption-bg: var\(--indigo\);/);
  });

  it("en oscuro, las franjas y el pie son grafito del mismo tono que el fondo, sin índigo ni ciruela", () => {
    expect(dark).to.include({ bg: "#0f1216", band: "#0a0c0f", "caption-bg": "#0a0c0f" });
    expect(Object.values(tokensOf(':root[data-theme="dark"] {'))).to.not.include.members(["#1c0b19", "#140d4f"]);
  });

  it("el oscuro por preferencia del sistema y el del botón tienen los mismos valores", () => {
    const start = css.indexOf(':root:not([data-theme="light"]) {');
    expect(start, "bloque de preferencia del sistema").to.be.above(0);
    const fromSystem = Object.fromEntries([...css.slice(start, css.indexOf("}", start)).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map(([, n, h]) => [n, h.toLowerCase()]));
    expect(fromSystem).to.deep.equal(tokensOf(':root[data-theme="dark"] {'));
  });

  it("fuera de las variables no hay colores escritos a mano", () => {
    const withoutTokens = css
      .replace(/:root \{[\s\S]*?\n\}/, "")
      .replace(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\) \{[\s\S]*?\n {2}\}\n\}/, "")
      .replace(/:root\[data-theme="dark"\] \{[\s\S]*?\n\}/, "");
    expect(withoutTokens.match(/#[0-9a-f]{3,8}\b|rgba?\(\d/gi)).to.equal(null);
  });

  it("aplica el tema guardado antes de pintar y ofrece el botón en todas las páginas", async () => {
    for (const path of ["/", "/products", "/ayuda", "/login"]) {
      const page = await request.get(path).expect(200);
      const head = page.text.slice(0, page.text.indexOf("</head>"));
      // Script normal (sin module ni defer) antes de la hoja de estilos.
      expect(head.indexOf('<script src="/js/theme.js"></script>'), path).to.be.above(0).and.below(head.indexOf("/css/styles.css"));
      expect(head).to.include('<meta name="color-scheme" content="light dark" />');
      expect(page.text, path).to.include("data-theme-toggle");
    }
    const script = await request.get("/js/theme.js").expect(200);
    expect(script.text).to.include('localStorage.getItem("tienda-tema")').and.include("catch");
  });
});
