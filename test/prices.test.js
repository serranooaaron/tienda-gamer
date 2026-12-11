import { expect } from "chai";
import Product from "../src/models/product.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { PRICE_HISTORY_MAX, priceChangeUpdate, priceChart, priceDrop } from "../src/utils/priceHistory.js";
import { PICKUP, createProduct, loginAs, productData, request } from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
// Una fecha fija de referencia: los tests no dependen de "hoy".
const NOW = new Date("2026-12-09T12:00:00Z");
const daysAgo = (days, from = NOW) => new Date(from.getTime() - days * DAY);
const real = () => new Date();

describe("Historial de precios", () => {
  describe("regla de la baja de precio", () => {
    const product = (history) => ({ price: history.at(-1)[0], priceHistory: history.map(([price, days]) => ({ price, from: daysAgo(days) })) });

    it("muestra la baja si el precio anterior rigió 7 días o más y bajó en los últimos 30", () => {
      const drop = priceDrop(product([[1000, 20], [800, 10]]), NOW);
      expect(drop).to.include({ previousPrice: 1000, percent: 20 });
    });

    it("no la muestra si el precio anterior rigió menos de 7 días", () => {
      expect(priceDrop(product([[1000, 16], [800, 10]]), NOW)).to.equal(null);
      // El borde exacto: 7 días justos cuentan.
      expect(priceDrop(product([[1000, 17], [800, 10]]), NOW)).to.not.equal(null);
    });

    it("no la muestra si la baja fue hace más de 30 días", () => {
      expect(priceDrop(product([[1000, 60], [800, 31]]), NOW)).to.equal(null);
      expect(priceDrop(product([[1000, 60], [800, 30]]), NOW)).to.not.equal(null);
    });

    it("no la muestra si el precio subió, se repitió o bajó menos de 1 %", () => {
      expect(priceDrop(product([[800, 20], [1000, 5]]), NOW)).to.equal(null);
      expect(priceDrop(product([[1000, 20], [1000, 5]]), NOW)).to.equal(null);
      expect(priceDrop(product([[100000, 20], [99600, 5]]), NOW)).to.equal(null);
    });

    it("compara solo con el precio inmediatamente anterior: dos bajas seguidas no inflan el descuento", () => {
      // 1000 durante meses, 900 dos días, 800 hoy: el "antes" sería 900, que no rigió una semana.
      expect(priceDrop(product([[1000, 90], [900, 7], [800, 5]]), NOW)).to.equal(null);
    });

    it("no muestra nada si el historial no coincide con el precio actual", () => {
      const p = product([[1000, 20], [800, 10]]);
      expect(priceDrop({ ...p, price: 750 }, NOW)).to.equal(null);
      expect(priceDrop({ price: 800 }, NOW)).to.equal(null);
    });
  });

  describe("registro de cambios", () => {
    it("no registra nada si el precio no cambia", () => {
      expect(priceChangeUpdate({ price: 500, priceHistory: [{ price: 500, from: NOW }] }, 500)).to.equal(null);
      expect(priceChangeUpdate({ price: 500 }, undefined)).to.equal(null);
    });

    it("en un producto viejo sin historial guarda su precio desde la última modificación y el nuevo desde hoy", () => {
      const updatedAt = daysAgo(40);
      const update = priceChangeUpdate({ price: 500, updatedAt }, 450, NOW);
      expect(update.$push.priceHistory.$each).to.deep.equal([{ price: 500, from: updatedAt }, { price: 450, from: NOW }]);
      expect(update.$push.priceHistory.$slice).to.equal(-PRICE_HISTORY_MAX);
    });

    it("un administrador crea un producto y su precio inicial queda en el historial", async () => {
      const { agent } = await loginAs("admin");
      const { body } = await agent.post("/api/products").send(productData({ price: 1200 })).expect(201);
      expect(body.payload.priceHistory).to.have.length(1);
      expect(body.payload.priceHistory[0].price).to.equal(1200);
    });

    it("cambiar el precio lo registra; cambiar otra cosa, o el mismo precio, no", async () => {
      const { agent } = await loginAs("admin");
      const product = await createProduct({ price: 1000, priceHistory: [{ price: 1000, from: daysAgo(10, real()) }] });

      await agent.put(`/api/products/${product._id}`).send({ stock: 7 }).expect(200);
      await agent.put(`/api/products/${product._id}`).send({ price: 1000 }).expect(200);
      expect((await Product.findById(product._id).lean()).priceHistory).to.have.length(1);

      await agent.put(`/api/products/${product._id}`).send({ price: 900 }).expect(200);
      const saved = await Product.findById(product._id).lean();
      expect(saved.priceHistory.map((entry) => entry.price)).to.deep.equal([1000, 900]);
      expect(saved.price).to.equal(900);
    });

    it("el historial lo escribe solo el servidor: lo que mande el panel se ignora", async () => {
      const { agent } = await loginAs("admin");
      const fake = [{ price: 99999, from: daysAgo(100, real()) }, { price: 100, from: real() }];
      const { body } = await agent.post("/api/products").send({ ...productData({ price: 100 }), priceHistory: fake }).expect(201);
      expect(body.payload.priceHistory.map((entry) => entry.price)).to.deep.equal([100]);

      await agent.put(`/api/products/${body.payload._id}`).send({ priceHistory: fake, stock: 3 }).expect(200);
      expect((await Product.findById(body.payload._id).lean()).priceHistory.map((entry) => entry.price)).to.deep.equal([100]);
    });

    it("solo un administrador puede cambiar precios", async () => {
      const product = await createProduct({ price: 1000 });
      await request.put(`/api/products/${product._id}`).send({ price: 1 }).expect(401);
      const { agent } = await loginAs();
      await agent.put(`/api/products/${product._id}`).send({ price: 1 }).expect(403);
      expect((await Product.findById(product._id).lean()).price).to.equal(1000);
    });

    it("la importación registra el precio al crear y el cambio al actualizar", async () => {
      const { agent } = await loginAs("admin");
      const row = { code: "IMP-PRECIO", title: "Producto importado", description: "Desde un archivo", price: 2000, stock: 4, category: "mouse" };
      await agent.post("/api/products/import").send({ products: [row] }).expect(201);
      let saved = await Product.findOne({ code: "IMP-PRECIO" }).lean();
      expect(saved.priceHistory.map((entry) => entry.price)).to.deep.equal([2000]);

      await agent.post("/api/products/import").send({ products: [{ code: "IMP-PRECIO", price: 1800 }] }).expect(201);
      saved = await Product.findOne({ code: "IMP-PRECIO" }).lean();
      expect(saved.priceHistory.map((entry) => entry.price)).to.deep.equal([2000, 1800]);
    });
  });

  describe("gráfico de 90 días", () => {
    it("sin cambios registrados no dibuja nada y dice si se sabe que el precio estuvo quieto", () => {
      expect(priceChart({ price: 500 }, NOW)).to.deep.equal({ changed: false, knownStable: false });
      expect(priceChart({ price: 500, priceHistory: [{ price: 500, from: daysAgo(100) }] }, NOW)).to.deep.equal({ changed: false, knownStable: true });
      expect(priceChart({ price: 500, priceHistory: [{ price: 500, from: daysAgo(20) }] }, NOW)).to.deep.equal({ changed: false, knownStable: false });
    });

    it("con un cambio en el período dibuja escalones desde hace 90 días hasta hoy, con el más alto y el más bajo", () => {
      const chart = priceChart({ price: 800, priceHistory: [{ price: 1000, from: daysAgo(200) }, { price: 1200, from: daysAgo(40) }, { price: 800, from: daysAgo(10) }] }, NOW);
      expect(chart.changed).to.equal(true);
      expect(chart).to.include({ min: 800, max: 1200 });
      expect(chart.from.getTime()).to.equal(daysAgo(90).getTime());
      expect(chart.changes.map((change) => change.price)).to.deep.equal([800, 1200, 1000]);
      expect(chart.path).to.match(/^M[\d.]+ [\d.]+( H[\d.]+ V[\d.]+)+ H[\d.]+$/);
      expect(chart.lowest.price).to.equal(800);
    });

    it("un producto nuevo arranca el gráfico cuando se cargó, no hace 90 días", () => {
      const chart = priceChart({ price: 900, priceHistory: [{ price: 1000, from: daysAgo(20) }, { price: 900, from: daysAgo(5) }] }, NOW);
      expect(chart.from.getTime()).to.equal(daysAgo(20).getTime());
    });
  });

  describe("en las páginas", () => {
    const dropped = () => ({ price: 800, priceHistory: [{ price: 1000, from: daysAgo(20, real()) }, { price: 800, from: daysAgo(3, real()) }] });

    it("la tarjeta y el detalle muestran la baja real con el precio anterior tachado", async () => {
      const product = await createProduct({ title: "Mouse en oferta", ...dropped() });
      const list = await request.get("/products").expect(200);
      expect(list.text).to.include("Bajó de precio").and.include("−20 %");
      expect(list.text).to.match(/<s class="price-drop__before"><span class="sr-only">Antes <\/span>\$\s1\.000<\/s>/);

      const detail = await request.get(`/products/${product._id}`).expect(200);
      expect(detail.text).to.include("Bajó de precio").and.include("durante al menos una semana");
      expect(detail.text).to.include('class="price-chart__line"');
    });

    it("sin una baja real no hay chip ni precio tachado, y el detalle lo explica con texto", async () => {
      const product = await createProduct({ title: "Mouse recién rebajado", price: 800, priceHistory: [{ price: 1000, from: daysAgo(4, real()) }, { price: 800, from: daysAgo(1, real()) }] });
      const list = await request.get("/products").expect(200);
      expect(list.text).to.not.include("Bajó de precio");
      const old = await createProduct({ title: "Mouse de siempre", price: 500 });
      const detail = await request.get(`/products/${old._id}`).expect(200);
      expect(detail.text).to.include("Todavía no hay cambios de precio registrados");
      // El que cambió hace poco igual muestra su gráfico.
      expect((await request.get(`/products/${product._id}`).expect(200)).text).to.include('class="price-chart__line"');
    });

    it("el detalle siempre dice cómo se paga y sin cuotas activas no promete cuotas", async () => {
      const product = await createProduct({ price: 9000 });
      const detail = await request.get(`/products/${product._id}`).expect(200);
      expect(detail.text).to.include("Pagá con Mercado Pago: tarjeta, débito o dinero en cuenta.");
      expect(detail.text).to.not.include("cuotas sin interés");
    });
  });
});

describe("Cuotas sin interés", () => {
  const original = { ...mercadoPago };
  afterEach(() => {
    Object.assign(mercadoPago, original);
    delete process.env.MP_ACCESS_TOKEN;
  });

  it("solo el administrador las configura", async () => {
    const body = { installments: { enabled: true, max: 6 } };
    await request.put("/api/settings/payments").send(body).expect(401);
    const { agent } = await loginAs();
    await agent.put("/api/settings/payments").send(body).expect(403);
    await agent.get("/api/settings/payments").expect(403);
  });

  it("rechaza datos inválidos, campos extra y operadores, sin cambiar nada", async () => {
    const { agent } = await loginAs("admin");
    const cases = [
      [{}, "Faltan los datos de las cuotas"],
      [{ installments: { enabled: "true", max: 6 } }, "sí o no"],
      [{ installments: { enabled: true, max: 5 } }, "puede ser 3, 6, 12"],
      [{ installments: { enabled: true, max: { $gt: 0 } } }, "puede ser 3, 6, 12"],
      [{ installments: { enabled: true, max: 6, interest: 0 } }, "Campos desconocidos: interest"],
      [{ installments: [true, 6] }, "Faltan los datos de las cuotas"],
    ];
    for (const [body, message] of cases) {
      const res = await agent.put("/api/settings/payments").send(body).expect(400);
      expect(res.body.message, JSON.stringify(body)).to.include(message);
    }
    const { body } = await agent.get("/api/settings/payments").expect(200);
    expect(body.payload).to.deep.equal({ installments: { enabled: false, max: 3 } });
  });

  it("activadas, aparecen en las tarjetas y en el detalle con el valor de cada cuota", async () => {
    const product = await createProduct({ price: 9000 });
    const { agent } = await loginAs("admin");
    await agent.put("/api/settings/payments").send({ installments: { enabled: true, max: 6 } }).expect(200);

    const list = await request.get("/products").expect(200);
    expect(list.text).to.match(/6 cuotas sin interés de \$\s1\.500/);
    const detail = await request.get(`/products/${product._id}`).expect(200);
    expect(detail.text).to.match(/<strong>6 cuotas sin interés<\/strong> de \$\s1\.500/);

    // Al desactivarlas, la tienda deja de anunciarlas en la página siguiente.
    await agent.put("/api/settings/payments").send({ installments: { enabled: false, max: 6 } }).expect(200);
    expect((await request.get("/products").expect(200)).text).to.not.include("cuotas sin interés");
  });

  it("el pago en Mercado Pago no ofrece más cuotas que las anunciadas, y sin cuotas activas no las limita", async () => {
    process.env.MP_ACCESS_TOKEN = "token-de-tests";
    const sent = [];
    mercadoPago.createPreference = async (preference) => {
      sent.push(preference);
      return { id: "pref-1", init_point: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-1" };
    };
    const buy = async (agent, cartId) => {
      const product = await createProduct({ price: 3000, stock: 5 });
      await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      const { body } = await agent.post("/api/orders").send(PICKUP).expect(201);
      await agent.post(`/api/orders/${body.payload._id}/pay`).expect(201);
    };

    const { agent, cartId } = await loginAs();
    await buy(agent, cartId);
    expect(sent.at(-1)).to.not.have.property("payment_methods");

    const admin = await loginAs("admin");
    await admin.agent.put("/api/settings/payments").send({ installments: { enabled: true, max: 12 } }).expect(200);
    await buy(agent, cartId);
    expect(sent.at(-1).payment_methods).to.deep.equal({ installments: 12 });
  });
});
