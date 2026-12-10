import { readFileSync } from "node:fs";
import { expect } from "chai";
import { createProduct, request } from "./helpers.js";

const css = readFileSync(new URL("../public/css/styles.css", import.meta.url), "utf8");

describe("Inicio, pie de página y páginas legales", () => {
  it("el inicio rota y hace pasar hasta cinco destacados; la copia de la cinta no se lee ni se enfoca", async () => {
    for (let i = 0; i < 7; i += 1) await createProduct({ title: `Destacado ${i}`, price: 1000 + i });
    const home = await request.get("/").expect(200);

    const slides = home.text.match(/data-showcase-slide/g) ?? [];
    expect(slides).to.have.length(5);
    // Solo el primero se ve sin JavaScript; los controles aparecen con JavaScript.
    expect(home.text.match(/data-showcase-slide hidden/g)).to.have.length(4);
    expect(home.text).to.include("data-showcase-controls hidden");

    const marquee = home.text.match(/<ul class="marquee__track">[\s\S]*?<\/ul>/)[0];
    expect(marquee.match(/class="marquee__item"/g)).to.have.length(5);
    expect(marquee.match(/class="marquee__item marquee__item--copy" aria-hidden="true"/g)).to.have.length(5);
    expect(marquee.match(/tabindex="-1"/g)).to.have.length(5);
  });

  it("las fotos de las tarjetas de producto no pueden agrandar su cuadro", () => {
    // Con aspect-ratio solo, una foto alta estiraba su tarjeta y las vecinas quedaban desparejas.
    expect(css).to.match(/\.product-card__media img \{ position: absolute; inset: 0; width: 100%; height: 100%; padding: inherit; box-sizing: border-box; object-fit: contain;/);
  });

  it("el rótulo de cada categoría reserva dos líneas, para que la foto quede igual con nombres cortos o largos", () => {
    expect(css).to.match(/\.category-banner__label \{ display: grid; place-items: center; min-height: 2\.6em; line-height: 1\.3;/);
  });

  it("ya no muestra la grilla de categorías: los banners llevan al catálogo con su filtro", async () => {
    await createProduct({ title: "Mother AM5", category: "motherboards", subcategory: "am5", brand: "MSI" });
    await createProduct({ title: "Placa de video", category: "placas-de-video", subcategory: "nvidia-geforce", brand: "Asus" });
    const home = await request.get("/").expect(200);

    expect(home.text).to.not.include("category-card").and.not.include("categories__item--wide");
    const banners = home.text.match(/<ul class="categories__track"[\s\S]*?<\/ul>/)[0];
    expect(banners).to.include('href="/products?category&#x3D;motherboards&amp;sub&#x3D;am5"').and.include("Motherboards AM5");
    // Todas las categorías tienen el mismo ancho, empezando por la primera con productos.
    expect(banners).to.match(/categories__item">\s*<a class="category-banner" href="\/products\?category&#x3D;placas-de-video"/);
    // Sin productos, el banner no aparece.
    expect(banners).to.not.include("Fuentes modulares");
    // El banner grande lleva a los procesadores.
    expect(home.text).to.match(/<a class="promo" href="\/products\?category&#x3D;procesadores">/);
  });

  it("la franja de arriba y el pie de página llevan a la ayuda, las páginas legales y las redes del autor", async () => {
    for (const path of ["/", "/products"]) {
      const page = await request.get(path).expect(200);
      expect(page.text, path).to.match(/<div class="top-strip">[\s\S]*?href="\/arrepentimiento"/);
      const footer = page.text.match(/<footer class="site-footer">[\s\S]*?<\/footer>/)[0];
      for (const href of ["/ayuda", "/garantia", "/terminos", "/arrepentimiento"]) expect(footer, href).to.include(`href="${href}"`);
      expect(footer).to.include('href="https://github.com/serranooaaron/" target="_blank" rel="noopener noreferrer"');
      expect(footer).to.include('href="https://www.linkedin.com/in/serranooaaron/" target="_blank" rel="noopener noreferrer"');
      expect(page.text).to.include('data-back-to-top aria-label="Volver arriba" hidden');
    }
  });

  it("los términos y la garantía existen y dicen que la tienda es de demostración", async () => {
    const terms = await request.get("/terminos").expect(200);
    expect(terms.text).to.include("Términos y condiciones").and.include("demostración").and.include('href="/arrepentimiento"');
    const warranty = await request.get("/garantia").expect(200);
    expect(warranty.text).to.include("Garantía").and.include("6 meses").and.include("demostración");
  });

  it("las animaciones se apagan con \"reducir movimiento\" y la cinta se puede pausar", async () => {
    const script = await request.get("/js/home.js").expect(200);
    expect(script.text).to.include("prefers-reduced-motion");
    const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).to.include(".marquee__item--copy { display: none; }");
    expect(reduced).to.include(".price-drop__chip::after");
    expect(css).to.include(".marquee__viewport.is-paused .marquee__track");
  });
});
