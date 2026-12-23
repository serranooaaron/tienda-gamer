import { expect } from "chai";
import Favorite from "../src/models/favorite.model.js";
import Product from "../src/models/product.model.js";
import User from "../src/models/user.model.js";
import { ALERT_GAP_HOURS, MAX_FAVORITES, sweepFavoriteAlerts } from "../src/services/favorites.service.js";
import { favoritesEmail } from "../src/utils/favoriteEmails.js";
import { mailer } from "../src/utils/mailer.js";
import { createProduct, loginAs, request } from "./helpers.js";

const HOUR = 60 * 60 * 1000;
const save = (agent, id) => agent.post(`/api/favorites/${id}`);
// Los montos usan un espacio que no corta la línea ("$\u00a0900"): se compara con espacios comunes.
const plain = (text) => text.replace(/\u00a0/g, " ");

describe("Favoritos", () => {
  const originalSend = mailer.send;
  let sent;

  beforeEach(() => {
    sent = [];
    mailer.send = async (email) => { sent.push(email); };
  });
  afterEach(() => {
    mailer.send = originalSend;
  });

  describe("guardar y quitar", () => {
    it("sin sesión la API responde 401 y la página lleva al ingreso", async () => {
      const product = await createProduct();
      await request.get("/api/favorites").expect(401);
      await request.post(`/api/favorites/${product._id}`).expect(401);
      await request.delete(`/api/favorites/${product._id}`).expect(401);
      await request.patch(`/api/favorites/${product._id}`).send({ notify: false }).expect(401);
      const page = await request.get("/favoritos").expect(302);
      expect(page.headers.location).to.equal("/login?next=%2Ffavoritos");
      expect(await Favorite.countDocuments()).to.equal(0);
    });

    it("guarda un producto con su precio y disponibilidad, y guardarlo otra vez no lo duplica", async () => {
      const buyer = await loginAs();
      const product = await createProduct({ price: 50000, stock: 0 });
      await save(buyer.agent, product._id).expect(201);
      await save(buyer.agent, product._id).expect(200);
      const favorites = await Favorite.find({ user: buyer.user._id }).lean();
      expect(favorites).to.have.length(1);
      expect(favorites[0]).to.include({ notify: true, savedPrice: 50000, seenPrice: 50000, seenAvailable: false });

      const { body } = await buyer.agent.get("/api/favorites").expect(200);
      expect(body.payload).to.have.length(1);
      expect(body.payload[0].product.title).to.equal(product.title);
      expect(body.payload[0].available).to.equal(false);
    });

    it("dos clics a la vez guardan el producto una sola vez", async () => {
      const buyer = await loginAs();
      const product = await createProduct();
      const statuses = (await Promise.all([save(buyer.agent, product._id), save(buyer.agent, product._id)])).map((res) => res.status);
      expect(statuses.sort()).to.deep.equal([200, 201]);
      expect(await Favorite.countDocuments({ user: buyer.user._id })).to.equal(1);
    });

    it("no guarda productos inexistentes, pausados, ids inválidos ni operadores", async () => {
      const buyer = await loginAs();
      const paused = await createProduct({ status: false });
      await save(buyer.agent, paused._id).expect(404);
      await save(buyer.agent, "6760a1b2c3d4e5f6a7b8c9d0").expect(404);
      await save(buyer.agent, "no-es-un-id").expect(404);
      await save(buyer.agent, encodeURIComponent(JSON.stringify({ $ne: null }))).expect(404);
      expect(await Favorite.countDocuments()).to.equal(0);
    });

    it("quita un producto, y quitar uno que no estaba responde igual", async () => {
      const buyer = await loginAs();
      const product = await createProduct();
      await save(buyer.agent, product._id).expect(201);
      await buyer.agent.delete(`/api/favorites/${product._id}`).expect(200);
      await buyer.agent.delete(`/api/favorites/${product._id}`).expect(200);
      expect(await Favorite.countDocuments()).to.equal(0);
    });

    it("cada persona ve y toca solo sus favoritos", async () => {
      const ana = await loginAs();
      const beto = await loginAs();
      const product = await createProduct();
      await save(ana.agent, product._id).expect(201);

      expect((await beto.agent.get("/api/favorites").expect(200)).body.payload).to.have.length(0);
      await beto.agent.delete(`/api/favorites/${product._id}`).expect(200);
      await beto.agent.patch(`/api/favorites/${product._id}`).send({ notify: false }).expect(404);
      expect(await Favorite.findOne({ user: ana.user._id }).lean()).to.include({ notify: true });
      expect((await beto.agent.get("/favoritos").expect(200)).text).to.not.include(product.title);
    });

    it(`deja guardar hasta ${MAX_FAVORITES} productos`, async () => {
      const buyer = await loginAs();
      const products = await Product.insertMany(Array.from({ length: MAX_FAVORITES + 1 }, (_, i) => ({
        title: `Producto del tope ${i}`, description: "Descripción del producto", code: `TOPE-${i}`, price: 100, stock: 5, category: "mouse",
      })));
      await Favorite.insertMany(products.slice(0, MAX_FAVORITES).map((product) => ({
        user: buyer.user._id, product: product._id, savedPrice: 100, seenPrice: 100, seenAvailable: true,
      })));
      const res = await save(buyer.agent, products.at(-1)._id).expect(409);
      expect(res.body.message).to.include(String(MAX_FAVORITES));
      // Uno que ya estaba se puede volver a guardar sin error.
      await save(buyer.agent, products[0]._id).expect(200);
    });

    it("al borrar un producto se borran sus favoritos, y uno huérfano se limpia al mirar la página", async () => {
      const admin = await loginAs("admin");
      const buyer = await loginAs();
      const [deleted, orphan, kept] = await Promise.all([createProduct(), createProduct(), createProduct()]);
      for (const product of [deleted, orphan, kept]) await save(buyer.agent, product._id).expect(201);

      await admin.agent.delete(`/api/products/${deleted._id}`).expect(204);
      expect(await Favorite.countDocuments({ product: deleted._id })).to.equal(0);

      await Product.deleteOne({ _id: orphan._id });
      const page = await buyer.agent.get("/favoritos").expect(200);
      expect(page.text).to.include(kept.title);
      expect(await Favorite.countDocuments({ user: buyer.user._id })).to.equal(1);
    });
  });

  describe("avisos de cada favorito", () => {
    it("acepta solo true o false", async () => {
      const buyer = await loginAs();
      const product = await createProduct();
      await save(buyer.agent, product._id).expect(201);
      for (const notify of ["false", 0, null, { $ne: null }, [false]]) {
        await buyer.agent.patch(`/api/favorites/${product._id}`).send({ notify }).expect(400);
      }
      await buyer.agent.patch(`/api/favorites/${product._id}`).send({ notify: false }).expect(200);
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ notify: false });
    });

    it("al volver a prenderlos toma el precio de ese momento, no avisa lo que pasó con los avisos apagados", async () => {
      const buyer = await loginAs();
      const product = await createProduct({ price: 1000 });
      await save(buyer.agent, product._id).expect(201);
      await buyer.agent.patch(`/api/favorites/${product._id}`).send({ notify: false }).expect(200);
      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);

      await buyer.agent.patch(`/api/favorites/${product._id}`).send({ notify: true }).expect(200);
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ notify: true, seenPrice: 800, savedPrice: 1000 });
      expect(await sweepFavoriteAlerts()).to.equal(0);
      expect(sent).to.have.length(0);
    });
  });

  describe("emails de novedades", () => {
    const favoriteOf = async ({ price = 1000, stock = 5, title } = {}) => {
      const buyer = await loginAs();
      const product = await createProduct({ price, stock, ...(title ? { title } : {}) });
      await save(buyer.agent, product._id).expect(201);
      return { buyer, product };
    };

    it("avisa una baja de precio una sola vez y toma el precio nuevo como referencia", async () => {
      const { buyer, product } = await favoriteOf({ price: 1000 });
      await Product.updateOne({ _id: product._id }, { $set: { price: 900 } });

      expect(await sweepFavoriteAlerts()).to.equal(1);
      expect(sent).to.have.length(1);
      expect(sent[0].to).to.equal(buyer.email);
      expect(sent[0].subject).to.include(product.title).and.include("bajó de precio");
      expect(plain(sent[0].text)).to.include("Bajó a $ 900").and.include("lo viste a $ 1.000").and.include("/favoritos");
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ seenPrice: 900, savedPrice: 1000 });

      expect(await sweepFavoriteAlerts({ now: new Date(Date.now() + 24 * HOUR) })).to.equal(0);
      expect(sent).to.have.length(1);
    });

    it("una baja de menos del 1 % no se avisa", async () => {
      const { product } = await favoriteOf({ price: 100000 });
      await Product.updateOne({ _id: product._id }, { $set: { price: 99500 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
    });

    it("una suba no se avisa ni mueve la referencia: la baja se mide contra el precio que vio", async () => {
      const { product } = await favoriteOf({ price: 1000 });
      await Product.updateOne({ _id: product._id }, { $set: { price: 1500 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
      await Product.updateOne({ _id: product._id }, { $set: { price: 1200 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
      await Product.updateOne({ _id: product._id }, { $set: { price: 950 } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
      expect(plain(sent[0].text)).to.include("lo viste a $ 1.000");
    });

    it("se queda sin stock sin avisar, y avisa cuando vuelve", async () => {
      const { buyer, product } = await favoriteOf({ stock: 2 });
      await Product.updateOne({ _id: product._id }, { $set: { stock: 0 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ seenAvailable: false });

      await Product.updateOne({ _id: product._id }, { $set: { stock: 3 } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
      expect(sent[0].subject).to.include("Volvió el stock");
      expect(plain(sent[0].text)).to.include("Volvió el stock: $ 1.000");
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ seenAvailable: true });
    });

    it("un producto guardado sin stock avisa cuando llega, y si además bajó lo dice", async () => {
      const { product } = await favoriteOf({ price: 1000, stock: 0 });
      await Product.updateOne({ _id: product._id }, { $set: { stock: 4, price: 800 } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
      expect(plain(sent[0].text)).to.include("Volvió el stock y bajó a $ 800 (lo viste a $ 1.000)");
    });

    it("un producto pausado no se avisa aunque tenga stock y baje", async () => {
      const { product } = await favoriteOf({ price: 1000 });
      await Product.updateOne({ _id: product._id }, { $set: { status: false, price: 500 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
    });

    it("junta las novedades de una persona en un solo email", async () => {
      const buyer = await loginAs();
      const [a, b] = await Promise.all([createProduct({ price: 1000 }), createProduct({ price: 2000, stock: 0 })]);
      await save(buyer.agent, a._id).expect(201);
      await save(buyer.agent, b._id).expect(201);
      await Product.updateOne({ _id: a._id }, { $set: { price: 700 } });
      await Product.updateOne({ _id: b._id }, { $set: { stock: 1 } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
      expect(sent).to.have.length(1);
      expect(sent[0].subject).to.include("2 novedades");
      expect(plain(sent[0].text)).to.include(a.title).and.include(b.title).and.include("un producto bajó de precio y uno volvió a tener stock");
    });

    it("con los avisos apagados no escribe", async () => {
      const { buyer, product } = await favoriteOf({ price: 1000 });
      await buyer.agent.patch(`/api/favorites/${product._id}`).send({ notify: false }).expect(200);
      await Product.updateOne({ _id: product._id }, { $set: { price: 500 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
    });

    it("sin el email confirmado no escribe y la novedad espera a que lo confirme", async () => {
      const { buyer, product } = await favoriteOf({ price: 1000 });
      await User.updateOne({ _id: buyer.user._id }, { $set: { emailVerified: false } });
      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      expect(await sweepFavoriteAlerts()).to.equal(0);
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ seenPrice: 1000 });

      await User.updateOne({ _id: buyer.user._id }, { $set: { emailVerified: true } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
    });

    it(`escribe como mucho una vez cada ${ALERT_GAP_HOURS} horas; lo que cambia en el medio sale después`, async () => {
      const { product } = await favoriteOf({ price: 1000 });
      const start = new Date();
      await Product.updateOne({ _id: product._id }, { $set: { price: 900 } });
      expect(await sweepFavoriteAlerts({ now: start })).to.equal(1);

      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      expect(await sweepFavoriteAlerts({ now: new Date(start.getTime() + 2 * HOUR) })).to.equal(0);
      expect(await sweepFavoriteAlerts({ now: new Date(start.getTime() + (ALERT_GAP_HOURS + 1) * HOUR) })).to.equal(1);
      expect(sent).to.have.length(2);
      expect(plain(sent[1].text)).to.include("Bajó a $ 800 (lo viste a $ 900)");
    });

    it("si el email falla, la novedad queda pendiente y sale en la vuelta siguiente", async () => {
      const { buyer, product } = await favoriteOf({ price: 1000 });
      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      mailer.send = async () => { throw new Error("Brevo caído"); };
      expect(await sweepFavoriteAlerts()).to.equal(0);
      expect(await User.findById(buyer.user._id).lean()).to.include({ favoritesNotifiedAt: null });
      expect(await Favorite.findOne({ user: buyer.user._id }).lean()).to.include({ seenPrice: 1000 });

      mailer.send = async (email) => { sent.push(email); };
      expect(await sweepFavoriteAlerts()).to.equal(1);
    });

    it("dos barridos a la vez mandan un solo email", async () => {
      const { product } = await favoriteOf({ price: 1000 });
      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      const counts = await Promise.all([sweepFavoriteAlerts(), sweepFavoriteAlerts()]);
      expect(counts.reduce((a, b) => a + b, 0)).to.equal(1);
      expect(sent).to.have.length(1);
    });

    it("funciona con cuentas anteriores a los favoritos, sin el campo del último aviso", async () => {
      const { buyer, product } = await favoriteOf({ price: 1000 });
      await User.collection.updateOne({ _id: buyer.user._id }, { $unset: { favoritesNotifiedAt: "" } });
      await Product.updateOne({ _id: product._id }, { $set: { price: 800 } });
      expect(await sweepFavoriteAlerts()).to.equal(1);
    });

    it("el email escapa el nombre del producto y lista como mucho diez", () => {
      const changes = Array.from({ length: 12 }, (_, i) => ({
        productId: String(i), title: i === 0 ? "<script>alert(1)</script> Mouse" : `Producto ${i}`, price: 900, previousPrice: 1000, backInStock: false,
      }));
      const email = favoritesEmail({ user: { first_name: "Ana" }, changes, base: "https://tienda.example" });
      expect(email.html).to.not.include("<script>alert(1)</script>");
      expect(email.html).to.include("&lt;script&gt;");
      expect(email.text).to.include("Y 2 más en tus favoritos").and.not.include("Producto 11");
      expect(email.subject).to.include("12 novedades");
    });
  });

  describe("vistas", () => {
    it("las tarjetas marcan los favoritos de quien mira, y sin sesión el corazón lleva al ingreso", async () => {
      const buyer = await loginAs();
      const [saved, other] = await Promise.all([createProduct(), createProduct()]);
      await save(buyer.agent, saved._id).expect(201);

      const page = (await buyer.agent.get("/products").expect(200)).text;
      expect(page).to.match(new RegExp(`data-favorite="${saved._id}"\\s+aria-pressed="true"`));
      expect(page).to.match(new RegExp(`data-favorite="${other._id}"\\s+aria-pressed="false"`));

      const guest = (await request.get("/products").expect(200)).text;
      expect(guest).to.include('href="/login?next=%2Fproducts"').and.not.include("data-favorite=");
    });

    it("el detalle de un producto agotado ofrece guardarlo para el aviso de stock", async () => {
      const buyer = await loginAs();
      const product = await createProduct({ stock: 0 });
      const before = (await buyer.agent.get(`/products/${product._id}`).expect(200)).text;
      expect(before).to.include("te avisamos cuando vuelva a haber stock").and.include('aria-pressed="false"');
      await save(buyer.agent, product._id).expect(201);
      const after = (await buyer.agent.get(`/products/${product._id}`).expect(200)).text;
      expect(after).to.include("Guardado. Te avisamos por email").and.include('aria-pressed="true"');
    });

    it("Mis favoritos muestra cuánto bajó, el estado, los avisos y escapa el nombre", async () => {
      const buyer = await loginAs();
      const cheaper = await createProduct({ price: 1000, title: "<b>Teclado</b> en oferta" });
      const out = await createProduct({ stock: 0 });
      await save(buyer.agent, cheaper._id).expect(201);
      await save(buyer.agent, out._id).expect(201);
      await buyer.agent.patch(`/api/favorites/${out._id}`).send({ notify: false }).expect(200);
      await Product.updateOne({ _id: cheaper._id }, { $set: { price: 750 } });

      const page = plain((await buyer.agent.get("/favoritos").expect(200)).text);
      expect(page).to.include("&lt;b&gt;Teclado&lt;/b&gt;").and.not.include("<b>Teclado</b>");
      expect(page).to.include("Bajó $ 250 (−25 %) desde que lo guardaste");
      expect(page).to.include("Sin stock");
      expect(page).to.match(new RegExp(`data-favorite-notify="${cheaper._id}" checked`));
      expect(page).to.match(new RegExp(`data-favorite-notify="${out._id}"\\s+/>`));
      expect(page).to.include("2</span> de 100 guardados");
    });

    it("Mis favoritos vacío invita a guardar, y avisa si falta confirmar el email", async () => {
      const buyer = await loginAs();
      await User.updateOne({ _id: buyer.user._id }, { $set: { emailVerified: false } });
      const page = (await buyer.agent.get("/favoritos").expect(200)).text;
      expect(page).to.include("Todavía no guardaste productos").and.include("Confirmá tu email para recibir los avisos");
      expect(page).to.match(/data-favorites-filled[^>]*|hidden\s+data-favorites-filled/);
    });
  });
});
