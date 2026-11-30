import { expect } from "chai";
import { buildFaq } from "../src/data/faq.js";
import { createProduct, loginAs, request } from "./helpers.js";

const keyboards = () =>
  Promise.all([
    createProduct({ title: "Teclado barato", category: "teclados", brand: "Redragon", price: 100, views: 1 }),
    createProduct({ title: "Teclado medio", category: "teclados", brand: "Logitech", price: 200, views: 9 }),
    createProduct({ title: "Teclado caro", category: "teclados", brand: "Logitech", price: 300, views: 5 }),
    createProduct({ title: "Teclado agotado", category: "teclados", brand: "Razer", price: 150, stock: 0 }),
    createProduct({ title: "Teclado pausado", category: "teclados", brand: "Razer", price: 120, status: false }),
    createProduct({ title: "Mouse", category: "mouse", brand: "Razer", price: 90 }),
  ]);

describe("Asistente de compra", () => {
  it("responde con las mismas preguntas frecuentes que /ayuda", async () => {
    const res = await request.get("/api/assistant/help").expect(200);
    const ids = buildFaq().flatMap((section) => section.items.map((item) => item.id));
    expect(res.body.payload.map((item) => item.id)).to.deep.equal(ids);
    expect(res.body.payload[0]).to.have.all.keys("id", "section", "q", "a", "keywords");
  });

  it("ofrece solo categorías con productos a la venta", async () => {
    await keyboards();
    const res = await request.get("/api/assistant/categories").expect(200);
    expect(res.body.payload).to.deep.equal([
      { value: "teclados", label: "Teclados", count: 3 },
      { value: "mouse", label: "Mouse", count: 1 },
    ]);
  });

  it("arma presupuestos y marcas con los productos reales de la categoría", async () => {
    await keyboards();
    const res = await request.get("/api/assistant/options?category=teclados").expect(200);
    const { total, budgets, brands } = res.body.payload;
    expect(total).to.equal(3);
    // Cada presupuesto tiene productos y ninguno es igual al más caro ("Sin límite" ya lo cubre).
    for (const budget of budgets) {
      expect(budget.count).to.be.greaterThan(0);
      expect(budget.value).to.be.lessThan(300);
    }
    // Razer solo tiene productos agotados o pausados: no aparece.
    expect(brands).to.deep.equal([{ value: "Logitech", count: 2 }, { value: "Redragon", count: 1 }]);
  });

  it("muestra hasta 3 productos a la venta, primero los más vistos, con el link al catálogo", async () => {
    await keyboards();
    const all = await request.get("/api/assistant/products?category=teclados").expect(200);
    expect(all.body.payload.products.map((p) => p.title)).to.deep.equal(["Teclado medio", "Teclado caro", "Teclado barato"]);
    expect(all.body.payload.catalogLink).to.equal("/products?category=teclados&sort=asc");

    const filtered = await request.get("/api/assistant/products?category=teclados&maxPrice=250&brand=Logitech").expect(200);
    expect(filtered.body.payload.products.map((p) => p.title)).to.deep.equal(["Teclado medio"]);
    expect(filtered.body.payload.catalogLink).to.equal("/products?category=teclados&brand=Logitech&sort=asc");
    // Solo los datos que se muestran: nada de stock exacto, vistas ni campos internos.
    expect(filtered.body.payload.products[0]).to.have.all.keys("id", "title", "price", "thumbnail", "brand", "lastUnits");
  });

  it("valida lo que llega por la URL: categoría inventada 400, marca o presupuesto inválidos se ignoran", async () => {
    await keyboards();
    await request.get("/api/assistant/options?category=heladeras").expect(400);
    await request.get("/api/assistant/products?category[$ne]=x").expect(400);
    await request.get("/api/assistant/products?category=constructor").expect(400);
    const res = await request.get("/api/assistant/products?category=teclados&brand=Intel&maxPrice=abc").expect(200);
    expect(res.body.payload.total).to.equal(3);
  });

  it("la burbuja aparece en la tienda pero no en el panel de administración", async () => {
    const home = await request.get("/").expect(200);
    expect(home.text).to.include("data-assistant");
    expect(home.text).to.include('src="/js/assistant.js"');
    const { agent } = await loginAs("admin");
    const admin = await agent.get("/admin").expect(200);
    expect(admin.text).to.not.include("data-assistant");
  });
});
