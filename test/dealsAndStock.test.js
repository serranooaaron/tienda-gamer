import { expect } from "chai";
import mongoose from "mongoose";
import { createProduct, request } from "./helpers.js";
import Product from "../src/models/product.model.js";
import { updatePaymentSettings } from "../src/services/settings.service.js";

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY);
// Producto con una baja real: el precio anterior rigió más de una semana y bajó hace pocos días.
const withDrop = (title, before, now, overrides = {}) =>
  createProduct({ title, price: now, priceHistory: [{ price: before, from: daysAgo(40) }, { price: now, from: daysAgo(3) }], ...overrides });
const dealsOf = (html) => html.match(/<section class="container section deals"[\s\S]*?<\/section>/)?.[0] ?? null;

describe("Inicio: bajas de precio y medios de pago", () => {
  it("muestra solo las bajas reales, la mayor primero, con el precio anterior tachado", async () => {
    await withDrop("Placa con baja chica", 100000, 95000);
    await withDrop("Procesador con baja grande", 200000, 150000);
    // Bajó hace menos de una semana después de otro cambio: no cuenta como baja.
    await createProduct({ title: "Cambio reciente", price: 900, priceHistory: [{ price: 1000, from: daysAgo(5) }, { price: 900, from: daysAgo(2) }] });
    // Subió de precio.
    await createProduct({ title: "Subió", price: 1200, priceHistory: [{ price: 1000, from: daysAgo(40) }, { price: 1200, from: daysAgo(3) }] });
    // Sin stock o sin publicar no se ofrecen.
    await withDrop("Sin stock con baja", 1000, 800, { stock: 0 });
    await withDrop("Borrador con baja", 1000, 800, { status: false });

    const deals = dealsOf((await request.get("/").expect(200)).text);
    expect(deals, "sección de bajas").to.be.a("string");
    expect(deals).to.include("Bajaron de precio").and.include("al menos una semana");
    const titles = [...deals.matchAll(/deal-card__title">([^<]+)</g)].map(([, title]) => title);
    expect(titles).to.deep.equal(["Procesador con baja grande", "Placa con baja chica"]);
    expect(deals).to.match(/<s class="deal-card__before"><span class="sr-only">Antes <\/span>\$\s?200\.000<\/s>/);
    expect(deals).to.include("−25%").and.include("−5%");
    // Con menos de cuatro no hay cinta: quedan quietos, sin copia ni botón de pausa.
    expect(deals).to.include("deals__viewport--static").and.not.include("data-marquee").and.not.include("marquee__item--copy");
  });

  it("con cuatro bajas o más pasa como cinta, y la copia no se lee ni se enfoca", async () => {
    for (let i = 0; i < 5; i += 1) await withDrop(`Baja ${i}`, 10000, 9000 - i * 100);
    const deals = dealsOf((await request.get("/").expect(200)).text);
    expect(deals).to.include("data-marquee").and.include("--marquee-duration: 30s").and.include("data-marquee-pause");
    expect(deals.match(/class="marquee__item"/g)).to.have.length(5);
    expect(deals.match(/class="marquee__item marquee__item--copy" aria-hidden="true"/g)).to.have.length(5);
    expect(deals.match(/tabindex="-1"/g)).to.have.length(5);
  });

  it("sin bajas reales la sección no aparece", async () => {
    await createProduct({ title: "Precio quieto" });
    expect(dealsOf((await request.get("/").expect(200)).text)).to.equal(null);
  });

  it("reemplaza el cartel de beneficios por los medios de pago con sus logos", async () => {
    const home = await request.get("/").expect(200);
    expect(home.text).to.not.include('class="perks"').and.not.include("Stock al momento");
    const payments = home.text.match(/<div class="payments">[\s\S]*?<\/ul>/)[0];
    for (const [file, alt] of [["mercado-pago", "Mercado Pago"], ["visa", "Visa"], ["mastercard", "Mastercard"]]) {
      expect(payments).to.include(`src="/image/pagos/${file}.svg" alt="${alt}"`);
      const logo = await request.get(`/image/pagos/${file}.svg`).expect(200);
      // Solo dibujo: nada de scripts, enlaces ni imágenes externas dentro del SVG.
      expect(logo.text ?? String(logo.body)).to.not.match(/<script|href|<image|<foreignObject|on\w+=/i);
    }
    expect(payments).to.not.include("cuotas sin interés");

    await updatePaymentSettings({ installments: { enabled: true, max: 6 } });
    const withInstallments = await request.get("/").expect(200);
    expect(withInstallments.text).to.include("Hasta 6 cuotas sin interés.");
  });
});

describe("Stock en vivo del detalle", () => {
  it("GET /api/products/:pid/stock devuelve solo el stock, sin caché", async () => {
    const product = await createProduct({ stock: 7 });
    const response = await request.get(`/api/products/${product._id}/stock`).expect(200);
    expect(response.body).to.deep.equal({ status: "success", payload: { stock: 7 } });
    expect(response.headers["cache-control"]).to.equal("no-store");
  });

  it("rechaza ids inválidos y no muestra productos inexistentes ni sin publicar", async () => {
    await request.get("/api/products/no-es-un-id/stock").expect(400);
    await request.get(`/api/products/${new mongoose.Types.ObjectId()}/stock`).expect(404);
    const draft = await createProduct({ status: false });
    await request.get(`/api/products/${draft._id}/stock`).expect(404);
    // Un operador de Mongo en la URL no pasa la validación del id.
    await request.get("/api/products/%7B%22%24ne%22%3Anull%7D/stock").expect(400);
  });

  it("el detalle trae el aviso en vivo con el stock inicial y ya no promete stock en la lista de beneficios", async () => {
    const product = await createProduct({ stock: 2 });
    const detail = await request.get(`/products/${product._id}`).expect(200);
    expect(detail.text).to.include(`data-stock-live="${product._id}" data-stock="2"`);
    expect(detail.text).to.match(/<span class="badge badge--warn" data-stock-badge>¡Últimas 2 unidades!<\/span>/);
    expect(detail.text).to.include('role="status" data-stock-live-announce').and.include('<script src="/js/productStock.js" type="module"></script>');
    expect(detail.text).to.not.include("Stock actualizado al momento");
    // El stock que cambia después de cargar la página lo informa la API.
    await Product.updateOne({ _id: product._id }, { $set: { stock: 0 } });
    const live = await request.get(`/api/products/${product._id}/stock`).expect(200);
    expect(live.body.payload.stock).to.equal(0);
  });
});
