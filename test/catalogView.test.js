import { expect } from "chai";
import { createProduct, request } from "./helpers.js";

describe("Catálogo en grilla o lista", () => {
  it("la tarjeta muestra marca, tipo, garantía, precio y un botón con el nombre del producto", async () => {
    await createProduct({ title: "Mouse <b>King</b> M724", brand: "Redragon", subcategory: "con-cable", warrantyMonths: 12, price: 300 });
    const page = await request.get("/products?category=mouse").expect(200);
    expect(page.text).to.include('<span class="product-card__brand">Redragon</span>');
    expect(page.text).to.include("Con cable · Garantía 12 meses");
    expect(page.text).to.include('aria-label="Agregar al carrito: Mouse &lt;b&gt;King&lt;/b&gt; M724"');
    expect(page.text).to.not.include("<b>King</b>");
  });

  it("un producto sin stock queda con el botón deshabilitado y lo dice", async () => {
    await createProduct({ title: "Mouse agotado", stock: 0 });
    const page = await request.get("/products").expect(200);
    expect(page.text).to.match(/disabled\s+aria-label="Agotado: Mouse agotado"/);
  });

  it("ofrece grilla o lista (con JavaScript) y la elección se aplica antes de pintar", async () => {
    const page = await request.get("/products").expect(200);
    expect(page.text).to.include('data-view-toggle hidden');
    expect(page.text).to.include('data-view-option="grid" aria-pressed="true"');
    expect(page.text).to.include('data-view-option="list" aria-pressed="false"');
    const script = await request.get("/js/theme.js").expect(200);
    expect(script.text).to.include('localStorage.getItem("tienda-vista") === "list"');
  });

  it("la barra lateral es un panel plegable con todas las categorías con productos", async () => {
    await createProduct({ title: "Teclado mecánico", category: "teclados", brand: "Redragon", subcategory: "mecanicos" });
    const page = await request.get("/products").expect(200);
    expect(page.text).to.include("data-side-panel");
    expect(page.text).to.include("Categorías y filtros");
    expect(page.text).to.match(/Todos los productos <small>1<\/small>/);
    expect(page.text).to.include("Ver todo Teclados");
  });
});
