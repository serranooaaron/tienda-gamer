import { expect } from "chai";
import Favorite from "../src/models/favorite.model.js";
import Product from "../src/models/product.model.js";
import { LOW_STOCK, lowStockReport, sweepLowStockAlerts } from "../src/services/lowStock.service.js";
import { lowStockEmail } from "../src/utils/lowStockEmails.js";
import { mailer } from "../src/utils/mailer.js";
import { createProduct, loginAs, request } from "./helpers.js";

const favoriteBy = async (count, product) => {
  for (let i = 0; i < count; i += 1) {
    const buyer = await loginAs();
    await Favorite.create({ user: buyer.user._id, product: product._id, savedPrice: product.price, seenPrice: product.price, seenAvailable: true });
  }
};

describe("Stock bajo", () => {
  const originalSend = mailer.send;
  let sent;
  beforeEach(() => {
    sent = [];
    mailer.send = async (email) => { sent.push(email); };
  });
  afterEach(() => { mailer.send = originalSend; });

  it(`lista los productos a la venta con ${LOW_STOCK} unidades o menos, agotados primero y después los más esperados`, async () => {
    const [out, two, twoWanted] = await Promise.all([
      createProduct({ title: "Agotado del panel", stock: 0 }),
      createProduct({ title: "Quedan dos A", stock: 2 }),
      createProduct({ title: "Quedan dos B", stock: 2 }),
      createProduct({ title: "Con stock de sobra", stock: LOW_STOCK + 1 }),
      createProduct({ title: "Pausado con poco", stock: 1, status: false }),
    ]);
    await favoriteBy(2, twoWanted);
    const report = await lowStockReport();
    expect(report.map((p) => p.title)).to.deep.equal([out.title, twoWanted.title, two.title]);
    expect(report[1].favorites).to.equal(2);
  });

  it("el panel muestra la sección solo al administrador general y escapa el nombre", async () => {
    const admin = await loginAs("admin");
    await createProduct({ title: "<b>Mouse</b> casi agotado", stock: 1 });
    const page = (await admin.agent.get("/admin").expect(200)).text;
    expect(page).to.include('id="stock-bajo"').and.include("Queda 1").and.include("&lt;b&gt;Mouse&lt;/b&gt;");
    const ventas = await loginAs("ventas");
    await ventas.agent.get("/admin").expect(403);
  });

  it("sin productos con poco stock el panel lo dice", async () => {
    const admin = await loginAs("admin");
    await createProduct({ stock: 50 });
    const page = (await admin.agent.get("/admin").expect(200)).text;
    expect(page).to.include("Ningún producto a la venta tiene 3 unidades o menos");
  });

  it("avisa por email a los administradores una vez por bajada, y de nuevo si se repone y vuelve a bajar", async () => {
    const admin = await loginAs("admin");
    await loginAs("ventas");
    const product = await createProduct({ title: "Teclado que se agota", stock: 2 });
    await favoriteBy(3, product);

    expect(await sweepLowStockAlerts()).to.equal(1);
    expect(sent.map((email) => email.to)).to.deep.equal([admin.email]);
    expect(sent[0].subject).to.include("Stock bajo: Teclado que se agota");
    expect(sent[0].text.replace(/\u00a0/g, " ")).to.include("Quedan 2 unidades · 3 personas lo tienen en favoritos").and.include("/admin#stock-bajo");

    expect(await sweepLowStockAlerts()).to.equal(0);
    await Product.updateOne({ _id: product._id }, { $set: { stock: 0 } });
    expect(await sweepLowStockAlerts()).to.equal(0);

    await Product.updateOne({ _id: product._id }, { $set: { stock: 10 } });
    expect(await sweepLowStockAlerts()).to.equal(0);
    expect((await Product.findById(product._id).lean()).lowStockAlerted).to.equal(false);
    await Product.updateOne({ _id: product._id }, { $set: { stock: 1 } });
    expect(await sweepLowStockAlerts()).to.equal(1);
    expect(sent).to.have.length(2);
  });

  it("junta varios productos en un email y no avisa los pausados", async () => {
    await loginAs("admin");
    await Promise.all([
      createProduct({ stock: 0 }), createProduct({ stock: 3 }), createProduct({ stock: 1, status: false }),
    ]);
    expect(await sweepLowStockAlerts()).to.equal(2);
    expect(sent).to.have.length(1);
    expect(sent[0].subject).to.include("2 productos con stock bajo");
  });

  it("si el email falla, el aviso queda pendiente para la vuelta siguiente", async () => {
    await loginAs("admin");
    const product = await createProduct({ stock: 1 });
    mailer.send = async () => { throw new Error("Brevo caído"); };
    expect(await sweepLowStockAlerts()).to.equal(0);
    expect((await Product.findById(product._id).lean()).lowStockAlerted).to.equal(false);
    mailer.send = async (email) => { sent.push(email); };
    expect(await sweepLowStockAlerts()).to.equal(1);
  });

  it("dos barridos a la vez avisan una sola vez", async () => {
    await loginAs("admin");
    await createProduct({ stock: 1 });
    const counts = await Promise.all([sweepLowStockAlerts(), sweepLowStockAlerts()]);
    expect(counts.reduce((a, b) => a + b, 0)).to.equal(1);
    expect(sent).to.have.length(1);
  });

  it("funciona con productos anteriores al aviso, sin el campo nuevo", async () => {
    await loginAs("admin");
    const product = await createProduct({ stock: 2 });
    await Product.collection.updateOne({ _id: product._id }, { $unset: { lowStockAlerted: "" } });
    expect(await sweepLowStockAlerts()).to.equal(1);
  });

  it("el email escapa el nombre y lista como mucho quince", () => {
    const products = Array.from({ length: 17 }, (_, i) => ({ title: i === 0 ? "<script>x</script> Mouse" : `Producto ${i}`, code: `P-${i}`, stock: 1, favorites: 0 }));
    const email = lowStockEmail({ user: { first_name: "Admin" }, products, base: "https://tienda.example" });
    expect(email.html).to.not.include("<script>x</script>");
    expect(email.html).to.include("&lt;script&gt;");
    expect(email.text).to.include("Y 2 más en el panel");
  });

  it("sin sesión no hay panel", async () => {
    await request.get("/admin").expect(302);
  });
});
