import { expect } from "chai";
import Product from "../src/models/product.model.js";
import { accentInsensitiveRegex } from "../src/utils/regex.js";
import { SUGGEST_PRODUCTS } from "../src/services/search.service.js";
import { createProduct, request } from "./helpers.js";

const suggest = (q) => request.get("/api/products/suggest").query(q === undefined ? {} : { q });

describe("Buscador con sugerencias", () => {
  it("sugiere productos sin distinguir acentos ni el orden de las palabras", async () => {
    await createProduct({ title: "Micrófono Redragon Quasar GM200", category: "microfonos", brand: "Redragon" });
    await createProduct({ title: "Mouse Logitech G203 Lightsync", brand: "Logitech" });
    await createProduct({ title: "Teclado mecánico Redragon Kumara" , category: "teclados", brand: "Redragon" });

    let { body } = await suggest("microfono").expect(200);
    expect(body.payload.products.map((p) => p.title)).to.deep.equal(["Micrófono Redragon Quasar GM200"]);
    ({ body } = await suggest("MICRÓFONO").expect(200));
    expect(body.payload.products).to.have.length(1);
    ({ body } = await suggest("logitech mouse").expect(200));
    expect(body.payload.products.map((p) => p.title)).to.deep.equal(["Mouse Logitech G203 Lightsync"]);
    ({ body } = await suggest("mecanico").expect(200));
    expect(body.payload.products[0]).to.include({ title: "Teclado mecánico Redragon Kumara", available: true });
    expect(body.payload.products[0].href).to.match(/^\/products\/[0-9a-f]{24}$/);
  });

  it("sugiere categorías y marcas, con links al catálogo", async () => {
    await createProduct({ title: "Teclado Redragon Kumara", category: "teclados", brand: "Redragon" });
    const { body } = await suggest("redr").expect(200);
    expect(body.payload.brands).to.deep.equal([{ label: "Redragon", href: "/products?q=Redragon" }]);

    const categories = (await suggest("teclad").expect(200)).body.payload.categories;
    expect(categories).to.deep.include({ label: "Teclados", href: "/products?category=teclados" });
  });

  it("muestra los más vistos primero, como mucho seis, y nunca los pausados", async () => {
    for (let i = 0; i < 8; i += 1) await createProduct({ title: `Auricular gamer modelo ${i}`, views: i, category: "auriculares" });
    await createProduct({ title: "Auricular gamer pausado", status: false, views: 100, category: "auriculares" });
    const { body } = await suggest("auricular").expect(200);
    expect(body.payload.products).to.have.length(SUGGEST_PRODUCTS);
    expect(body.payload.products[0].title).to.equal("Auricular gamer modelo 7");
    expect(body.payload.products.map((p) => p.title)).to.not.include("Auricular gamer pausado");
  });

  it("avisa si un producto no tiene stock", async () => {
    await createProduct({ title: "Monitor curvo agotado", stock: 0, category: "monitores" });
    const { body } = await suggest("monitor curvo").expect(200);
    expect(body.payload.products[0].available).to.equal(false);
  });

  it("con menos de dos letras, operadores o textos raros no busca ni falla", async () => {
    await createProduct({ title: "Mouse Redragon Cobra" });
    for (const q of [undefined, "", " ", "m"]) {
      const { body } = await suggest(q).expect(200);
      expect(body.payload.products).to.have.length(0);
    }
    // Un objeto en la query llega como texto o se ignora: nunca como operador.
    const injected = await request.get("/api/products/suggest?q[$ne]=x").expect(200);
    expect(injected.body.payload.products).to.have.length(0);
    for (const q of ["(a+)+$", ".*", "[", "\\", "x".repeat(5000)]) {
      const { body } = await suggest(q).expect(200);
      expect(body.payload.q.length).to.be.at.most(60);
    }
  });

  it("deja reusar la respuesta un minuto", async () => {
    const res = await suggest("mouse").expect(200);
    expect(res.headers["cache-control"]).to.equal("public, max-age=60");
  });

  it("el catálogo también busca sin distinguir acentos", async () => {
    await createProduct({ title: "Ratón inalámbrico de prueba" });
    const page = (await request.get("/products").query({ q: "raton inalambrico" }).expect(200)).text;
    expect(page).to.include("Ratón inalámbrico de prueba");
  });

  it("el patrón sin acentos escapa lo que escribe la persona", () => {
    const pattern = new RegExp(accentInsensitiveRegex("a.b (c)"), "i");
    expect(pattern.test("á.b (ç)")).to.equal(true);
    expect(pattern.test("axb (c)")).to.equal(false);
  });

  it("el catálogo tiene el buscador como combobox, que sin JavaScript sigue siendo un formulario", async () => {
    const page = (await request.get("/products").expect(200)).text;
    expect(page).to.match(/id="q"[^>]*role="combobox"/s);
    expect(page).to.include('aria-controls="q-suggestions"').and.include('<script src="/js/searchSuggest.js"');
    expect(page).to.match(/<form class="catalog-form"[^>]*action="\/products"/);
  });

  it("los datos de la sugerencia salen tal cual: el navegador los muestra como texto", async () => {
    await createProduct({ title: "<img src=x onerror=alert(1)> Mouse" });
    const { body } = await suggest("mouse").expect(200);
    expect(body.payload.products[0].title).to.equal("<img src=x onerror=alert(1)> Mouse");
    expect(await Product.countDocuments()).to.equal(1);
  });
});
