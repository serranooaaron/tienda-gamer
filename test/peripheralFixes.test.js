import { expect } from "chai";
import Product from "../src/models/product.model.js";
import products from "../src/data/products.js";
import { seedProducts } from "../src/data/seeders.js";
import { PERIPHERAL_FIXES, fixPeripherals } from "../src/data/peripheralFixes.js";
import { productData } from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const loaded = new Date(Date.now() - 60 * DAY);
// Los 9 periféricos como quedaron en Atlas: precio de prueba y su historial de un solo precio.
const loadOld = () =>
  Product.insertMany(PERIPHERAL_FIXES.map(({ code, title, price }) =>
    productData({ code, title, price, category: "mouse", priceHistory: [{ price, from: loaded }] })));

describe("Corrección de los periféricos del catálogo inicial", () => {
  it("los datos nuevos llevan marca, tildes y precios reales, y el Cybill es el H312", () => {
    const peripherals = PERIPHERAL_FIXES.map((fix) => products.find((product) => product.code === (fix.newCode ?? fix.code)));
    for (const product of peripherals) {
      expect(product, "falta en products.js").to.be.an("object");
      expect(product.title).to.include("Redragon");
      expect(product.price, product.title).to.be.within(10000, 200000);
      expect(`${product.title} ${product.description}`).to.not.match(/Microfono|precision|bateria|raton|inalambrico/);
    }
    expect(products.find((product) => product.code === "CYBILL-H312")).to.include({ title: "Auriculares Redragon Cybill H312", model: "H312 Cybill" });
    expect(products.some((product) => product.code === "CYBILL-H510")).to.equal(false);
  });

  it("sin aplicar solo informa y no cambia nada", async () => {
    await loadOld();
    const report = await fixPeripherals();
    expect(report.every((row) => row.result === "se corregiría")).to.equal(true);
    expect(await Product.findOne({ code: "QUASAR-GM200" }).lean()).to.include({ title: "Microfono Quasar GM200", price: 540 });
  });

  it("aplicada corrige nombre, código, precio y ficha, y reinicia el historial con el precio nuevo", async () => {
    await loadOld();
    const now = new Date();
    await fixPeripherals({ apply: true, now });

    const quasar = await Product.findOne({ code: "QUASAR-GM200" }).lean();
    expect(quasar).to.include({ title: "Micrófono Redragon Quasar GM200", price: 59990 });
    // Un solo precio en el historial: el gráfico no muestra una suba desde el precio de prueba.
    expect(quasar.priceHistory).to.have.length(1);
    expect(quasar.priceHistory[0]).to.include({ price: 59990 });
    expect(quasar.priceHistory[0].from.getTime()).to.equal(now.getTime());

    expect(await Product.countDocuments({ code: "CYBILL-H510" })).to.equal(0);
    expect(await Product.findOne({ code: "CYBILL-H312" }).lean()).to.include({ title: "Auriculares Redragon Cybill H312", model: "H312 Cybill", price: 86990 });
  });

  it("se puede correr de nuevo sin efecto y el seed no duplica el Cybill", async () => {
    await loadOld();
    await fixPeripherals({ apply: true });
    const again = await fixPeripherals({ apply: true });
    expect(again.find((row) => row.code === "CYBILL-H510").result).to.include("no está en la base");
    expect(again.filter((row) => row.result === "corregido")).to.have.length(0);

    await seedProducts();
    expect(await Product.countDocuments({ code: "CYBILL-H312" })).to.equal(1);
    expect(await Product.countDocuments({ code: "CYBILL-H510" })).to.equal(0);
  });

  it("no pisa un producto que el administrador ya cambió desde el panel", async () => {
    await loadOld();
    await Product.updateOne({ code: "ARES-H120" }, { $set: { price: 31000 } });
    const report = await fixPeripherals({ apply: true });
    expect(report.find((row) => row.code === "ARES-H120").result).to.include("cambiado desde el panel");
    expect(await Product.findOne({ code: "ARES-H120" }).lean()).to.include({ price: 31000, title: "Auriculares Ares H120" });
  });
});
