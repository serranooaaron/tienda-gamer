import { expect } from "chai";
import mongoose from "mongoose";
import AuditLog from "../src/models/auditLog.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import Review from "../src/models/review.model.js";
import { COMMENT_MAX, REVIEWS_PER_PAGE, refreshRating } from "../src/services/reviews.service.js";
import { mailer } from "../src/utils/mailer.js";
import { createProduct, loginAs, request } from "./helpers.js";

let counter = 0;

// Una compra ya hecha. Por defecto, pagada y entregada.
const buy = (userId, products, { status = "pagada", shipping = "entregado", ...rest } = {}) => {
  counter += 1;
  return Order.create({
    code: `TG-RES${counter}`,
    user: userId,
    items: [products].flat().map((product) => ({ product: product._id, title: product.title, price: product.price, quantity: 1 })),
    subtotal: 100,
    total: 100,
    status,
    shipping: shipping && { method: "retiro-local", label: "Retiro en el local", cost: 0, contact: { name: "Ana Prueba", phone: "11 5555 0000" }, status: shipping },
    ...rest,
  });
};

const reviewsUrl = (product) => `/api/products/${product._id}/reviews`;
const ratingOf = async (product) => {
  const { ratingAvg, ratingCount } = await Product.findById(product._id).lean();
  return { ratingAvg, ratingCount };
};
// Una persona nueva que compró y recibió el producto.
const buyer = async (product) => {
  const account = await loginAs();
  await buy(account.user._id, product);
  return account;
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
const visibleText = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("Reseñas de compradores", () => {
  let product;
  beforeEach(async () => {
    product = await createProduct();
  });
  afterEach(() => Order.deleteMany({}));

  describe("Quién puede opinar", () => {
    it("quien compró y recibió el producto deja su reseña y el producto suma el puntaje", async () => {
      const { agent, user } = await buyer(product);
      const res = await agent.put(reviewsUrl(product)).send({ rating: 4, comment: "  Muy cómodo.\n\n\n\nLo uso todos los días.  " });
      expect(res.status, res.text).to.equal(200);
      expect(res.body.payload).to.include({ ratingAvg: 4, ratingCount: 1 });
      expect(res.body.payload.review).to.include({ rating: 4, comment: "Muy cómodo.\n\nLo uso todos los días.", author: "Ana P.", mine: true });

      const saved = await Review.findOne({ product: product._id }).lean();
      expect(String(saved.user)).to.equal(String(user._id));
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 4, ratingCount: 1 });
    });

    it("sin sesión responde 401 y no guarda nada", async () => {
      await request.put(reviewsUrl(product)).send({ rating: 5 }).expect(401);
      await request.delete(reviewsUrl(product)).expect(401);
      expect(await Review.countDocuments()).to.equal(0);
    });

    it("no puede opinar quien no lo compró, todavía no lo recibió, no lo pagó o se arrepintió", async () => {
      const other = await createProduct();
      const cases = [
        ["sin compras", () => null],
        ["compró otro producto", (id) => buy(id, other)],
        ["en camino", (id) => buy(id, product, { shipping: "despachado" })],
        ["pendiente", (id) => buy(id, product, { status: "pendiente", shipping: "pendiente" })],
        ["cancelada", (id) => buy(id, product, { status: "cancelada" })],
        ["con arrepentimiento", (id) => buy(id, product, { withdrawal: { code: `ARR-${counter}`, requestedAt: new Date() } })],
      ];
      for (const [name, setup] of cases) {
        const { agent, user } = await loginAs();
        await setup(user._id);
        const res = await agent.put(reviewsUrl(product)).send({ rating: 5 });
        expect(res.status, name).to.equal(403);
        expect(res.body.message, name).to.be.a("string").and.not.equal("");
      }
      expect(await Review.countDocuments()).to.equal(0);
      expect((await ratingOf(product)).ratingCount).to.equal(0);
    });

    it("las compras pagadas anteriores a los envíos también valen", async () => {
      const { agent, user } = await loginAs();
      await buy(user._id, product, { shipping: null });
      await agent.put(reviewsUrl(product)).send({ rating: 5 }).expect(200);
    });

    it("las cuentas de la tienda no opinan, aunque hayan comprado", async () => {
      for (const role of ["admin", "ventas"]) {
        const { agent, user } = await loginAs(role);
        await buy(user._id, product);
        const res = await agent.put(reviewsUrl(product)).send({ rating: 5 });
        expect(res.status, role).to.equal(403);
      }
      expect(await Review.countDocuments()).to.equal(0);
    });
  });

  describe("Una reseña por persona y producto", () => {
    it("volver a opinar reemplaza la anterior y el promedio se recalcula", async () => {
      const first = await buyer(product);
      const second = await buyer(product);
      await first.agent.put(reviewsUrl(product)).send({ rating: 5, comment: "Excelente" }).expect(200);
      await second.agent.put(reviewsUrl(product)).send({ rating: 4 }).expect(200);
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 4.5, ratingCount: 2 });

      await first.agent.put(reviewsUrl(product)).send({ rating: 2 }).expect(200);
      expect(await Review.countDocuments({ product: product._id })).to.equal(2);
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 3, ratingCount: 2 });
      // La edición sin comentario lo borra: vale lo último que mandó.
      expect((await Review.findOne({ user: first.user._id }).lean()).comment).to.equal("");
    });

    it("dos envíos a la vez dejan una sola reseña y el promedio correcto", async () => {
      const people = await Promise.all([buyer(product), buyer(product), buyer(product)]);
      const results = await Promise.all(people.flatMap(({ agent }, index) => [
        agent.put(reviewsUrl(product)).send({ rating: index + 3 }),
        agent.put(reviewsUrl(product)).send({ rating: index + 3 }),
      ]));
      expect(results.map((res) => res.status)).to.deep.equal([200, 200, 200, 200, 200, 200]);
      expect(await Review.countDocuments({ product: product._id })).to.equal(3);
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 4, ratingCount: 3 });
    });

    it("cada persona borra solo la suya", async () => {
      const first = await buyer(product);
      const second = await buyer(product);
      await first.agent.put(reviewsUrl(product)).send({ rating: 1 }).expect(200);
      await second.agent.delete(reviewsUrl(product)).expect(404);
      expect(await Review.countDocuments()).to.equal(1);

      const res = await first.agent.delete(reviewsUrl(product)).expect(200);
      expect(res.body.payload).to.deep.equal({ ratingAvg: 0, ratingCount: 0 });
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 0, ratingCount: 0 });
    });
  });

  describe("Datos inválidos", () => {
    it("el puntaje es un número entero de 1 a 5", async () => {
      const { agent } = await buyer(product);
      for (const rating of [undefined, null, 0, 6, 4.5, -1, "5", true, [5], { $gt: 0 }]) {
        const res = await agent.put(reviewsUrl(product)).send({ rating });
        expect(res.status, JSON.stringify(rating)).to.equal(400);
        expect(res.body.field).to.equal("rating");
      }
      await agent.put(reviewsUrl(product)).expect(400);
      expect(await Review.countDocuments()).to.equal(0);
    });

    it("el comentario es texto y tiene un tope", async () => {
      const { agent } = await buyer(product);
      for (const comment of [{ $ne: null }, ["hola"], 5, "x".repeat(COMMENT_MAX + 1), "x".repeat(10000)]) {
        const res = await agent.put(reviewsUrl(product)).send({ rating: 5, comment });
        expect(res.status).to.equal(400);
        expect(res.body.field).to.equal("comment");
      }
      await agent.put(reviewsUrl(product)).send({ rating: 5, comment: "x".repeat(COMMENT_MAX) }).expect(200);
    });

    it("los campos de más se ignoran: nadie elige el autor, la fecha ni el estado", async () => {
      const { agent, user } = await buyer(product);
      const stranger = new mongoose.Types.ObjectId();
      await agent.put(reviewsUrl(product)).send({ rating: 5, user: stranger, product: stranger, hidden: true, createdAt: "2000-01-01", _id: stranger }).expect(200);
      const saved = await Review.findOne().lean();
      expect(String(saved.user)).to.equal(String(user._id));
      expect(String(saved.product)).to.equal(String(product._id));
      expect(saved.hidden).to.equal(false);
      expect(saved.createdAt.getFullYear()).to.be.above(2020);
      expect(String(saved._id)).to.not.equal(String(stranger));
    });

    it("un producto que no existe o no está a la venta responde 404", async () => {
      const off = await createProduct({ status: false });
      const { agent } = await buyer(off);
      for (const id of ["cualquiera", new mongoose.Types.ObjectId(), off._id]) {
        await agent.put(`/api/products/${id}/reviews`).send({ rating: 5 }).expect(404);
        await request.get(`/api/products/${id}/reviews`).expect(404);
      }
    });

    it("el puntaje de un producto no se puede escribir desde el panel ni con una importación", async () => {
      const { agent } = await loginAs("admin");
      await agent.put(`/api/products/${product._id}`).send({ price: 200, ratingAvg: 5, ratingCount: 999 }).expect(200);
      const saved = await Product.findById(product._id).lean();
      expect(saved.price).to.equal(200);
      expect(saved).to.include({ ratingAvg: 0, ratingCount: 0 });
    });
  });

  describe("Lista pública", () => {
    it("va por páginas, de la más nueva a la más vieja, sin datos de la cuenta", async () => {
      const total = REVIEWS_PER_PAGE + 2;
      const { user, email } = await loginAs();
      await Review.insertMany(Array.from({ length: total }, (_, index) => ({
        product: product._id,
        user: index === total - 1 ? user._id : new mongoose.Types.ObjectId(),
        rating: 5,
        comment: `Comentario ${index}`,
        createdAt: new Date(2026, 0, index + 1),
      })), { timestamps: false });
      await refreshRating(product._id);

      const first = await request.get(reviewsUrl(product)).expect(200);
      expect(first.body.payload).to.include({ page: 1, totalPages: 2, ratingAvg: 5, ratingCount: total });
      expect(first.body.payload.reviews).to.have.length(REVIEWS_PER_PAGE);
      expect(first.body.payload.reviews[0].comment).to.equal(`Comentario ${total - 1}`);
      expect(first.text).to.not.include(email).and.not.include(String(user._id)).and.not.include("password");

      const second = await request.get(`${reviewsUrl(product)}?page=2`).expect(200);
      expect(second.body.payload.reviews).to.have.length(2);
      // Fuera de rango o mal escrita, muestra una página que existe.
      expect((await request.get(`${reviewsUrl(product)}?page=99`)).body.payload.page).to.equal(2);
      expect((await request.get(`${reviewsUrl(product)}?page[$gt]=1`)).body.payload.page).to.equal(1);
    });
  });

  describe("Moderación", () => {
    it("el administrador oculta y vuelve a mostrar una reseña: no se ve, no cuenta y queda registrado", async () => {
      const { agent } = await buyer(product);
      const other = await buyer(product);
      await agent.put(reviewsUrl(product)).send({ rating: 1, comment: "Texto con insultos" }).expect(200);
      await other.agent.put(reviewsUrl(product)).send({ rating: 5 }).expect(200);
      const review = await Review.findOne({ rating: 1 }).lean();
      const admin = await loginAs("admin");
      const url = `${reviewsUrl(product)}/${review._id}`;

      const hidden = await admin.agent.patch(url).send({ hidden: true }).expect(200);
      expect(hidden.body.payload).to.include({ hidden: true, ratingAvg: 5, ratingCount: 1 });
      // Repetirlo no cambia nada ni agrega otra entrada al registro.
      await admin.agent.patch(url).send({ hidden: true }).expect(200);
      expect(await AuditLog.countDocuments({ action: "resena.ocultada" })).to.equal(1);
      expect(await AuditLog.findOne({ action: "resena.ocultada" }).lean()).to.include({ actorEmail: admin.email });

      expect((await request.get(reviewsUrl(product))).text).to.not.include("insultos");
      expect((await request.get(`/products/${product._id}`)).text).to.not.include("insultos");
      const adminPage = await admin.agent.get(`/products/${product._id}`);
      expect(adminPage.text).to.include("insultos").and.to.include("data-review-visibility");

      await admin.agent.patch(url).send({ hidden: false }).expect(200);
      expect(await ratingOf(product)).to.deep.equal({ ratingAvg: 3, ratingCount: 2 });
      expect(await AuditLog.countDocuments({ action: "resena.restaurada" })).to.equal(1);
    });

    it("quien la escribió no la puede editar ni borrar para volver a publicarla", async () => {
      const { agent } = await buyer(product);
      await agent.put(reviewsUrl(product)).send({ rating: 1, comment: "Texto con insultos" }).expect(200);
      await Review.updateOne({}, { $set: { hidden: true } });
      await refreshRating(product._id);

      await agent.put(reviewsUrl(product)).send({ rating: 1, comment: "Otra vez" }).expect(409);
      await agent.delete(reviewsUrl(product)).expect(409);
      const saved = await Review.findOne().lean();
      expect(saved).to.include({ hidden: true, comment: "Texto con insultos" });
      expect((await ratingOf(product)).ratingCount).to.equal(0);
      const page = await agent.get(`/products/${product._id}`);
      expect(page.text).to.include("ocultó tu reseña").and.not.include("data-review-form");
    });

    it("solo el administrador modera", async () => {
      const { agent } = await buyer(product);
      await agent.put(reviewsUrl(product)).send({ rating: 3 }).expect(200);
      const url = `${reviewsUrl(product)}/${(await Review.findOne().lean())._id}`;
      await request.patch(url).send({ hidden: true }).expect(401);
      await agent.patch(url).send({ hidden: true }).expect(403);
      await (await loginAs("ventas")).agent.patch(url).send({ hidden: true }).expect(403);

      const admin = await loginAs("admin");
      for (const hidden of [undefined, "true", 1, { $ne: false }]) await admin.agent.patch(url).send({ hidden }).expect(400);
      const other = await createProduct();
      await admin.agent.patch(`${reviewsUrl(other)}/${url.split("/").pop()}`).send({ hidden: true }).expect(404);
      await admin.agent.patch(`${reviewsUrl(product)}/no-es-un-id`).send({ hidden: true }).expect(404);
      expect(await Review.countDocuments({ hidden: false })).to.equal(1);
    });
  });

  it("al borrar un producto se borran sus reseñas", async () => {
    const other = await createProduct();
    const { agent } = await buyer([product, other]);
    await agent.put(reviewsUrl(product)).send({ rating: 3 }).expect(200);
    await agent.put(reviewsUrl(other)).send({ rating: 3 }).expect(200);
    await (await loginAs("admin")).agent.delete(`/api/products/${product._id}`).expect(204);
    expect((await Review.find().lean()).map((review) => String(review.product))).to.deep.equal([String(other._id)]);
  });

  describe("Orden por puntaje", () => {
    const titles = (html) => [...html.matchAll(/class="product-card__title"[^>]*>\s*(?:<a[^>]*>)?\s*([^<]+?)\s*</g)].map((match) => match[1]);
    const rated = (title, ratingAvg, ratingCount) => createProduct({ title, ratingAvg, ratingCount });

    beforeEach(async () => {
      await Product.deleteMany({});
      await rated("Cuatro con ocho", 4.8, 3);
      await rated("Sin opiniones", 0, 0);
      await rated("Cinco con una", 5, 1);
      await rated("Cinco con doce", 5, 12);
      const old = await rated("Cargado antes", 0, 0);
      await Product.collection.updateOne({ _id: old._id }, { $unset: { ratingAvg: "", ratingCount: "" } });
    });
    const EXPECTED = ["Cinco con doce", "Cinco con una", "Cuatro con ocho"];

    it("el catálogo pone primero los mejor puntuados y, si empatan, los que tienen más reseñas", async () => {
      const { text } = await request.get("/products?sort=rating").expect(200);
      const list = titles(text);
      expect(list.slice(0, 3)).to.deep.equal(EXPECTED);
      expect(list.slice(3)).to.have.members(["Sin opiniones", "Cargado antes"]);
      expect(text).to.include('<option value="rating" selected>Mejor puntuados</option>');
      expect(text).to.not.include("Todavía no hay reseñas");
    });

    it("la API acepta el mismo orden", async () => {
      const { body } = await request.get("/api/products").query({ sort: "rating" }).expect(200);
      expect(body.payload.slice(0, 3).map((item) => item.title)).to.deep.equal(EXPECTED);
    });

    it("ningún producto se repite ni se pierde entre páginas, aunque todos empaten", async () => {
      await Product.deleteMany({});
      for (let i = 0; i < 20; i += 1) await createProduct();
      for (const sort of ["rating", "asc", "desc"]) {
        const pages = await Promise.all([1, 2, 3].map((page) => request.get("/api/products").query({ sort, page, limit: 8 }).expect(200)));
        const ids = pages.flatMap((res) => res.body.payload.map((item) => item._id));
        expect(new Set(ids).size, sort).to.equal(20);
      }
    });

    it("si ningún producto de la lista tiene reseñas, la página lo dice", async () => {
      await Product.updateMany({}, { ratingAvg: 0, ratingCount: 0 });
      expect((await request.get("/products?sort=rating").expect(200)).text).to.include("Todavía no hay reseñas");
      expect((await request.get("/products?sort=asc").expect(200)).text).to.not.include("Todavía no hay reseñas");
      expect((await request.get("/products?sort=rating&q=nadaquecoincida").expect(200)).text).to.not.include("Todavía no hay reseñas");
    });

    it("un orden que no existe se ignora", async () => {
      for (const query of ["sort=constructor", "sort=ratingAvg", "sort[$gt]=", "sort=asc&sort=rating"]) {
        expect((await request.get(`/products?${query}`).expect(200)).text, query).to.include('<option value="" selected>Relevancia</option>');
        expect((await request.get(`/api/products?${query}`).expect(200)).body.payload, query).to.have.length(5);
      }
    });
  });

  describe("Invitación a opinar", () => {
    const originalSend = mailer.send;
    let sent;
    let staff;
    beforeEach(async () => {
      sent = [];
      mailer.send = async (email) => { sent.push(email); };
      process.env.APP_URL = "https://tienda.example";
      staff = await loginAs("ventas");
    });
    afterEach(() => {
      mailer.send = originalSend;
      delete process.env.APP_URL;
    });
    const deliver = async (order, status = 200) => {
      const res = await staff.agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "entregado" });
      expect(res.status, res.text).to.equal(status);
      await settle();
    };
    const ready = (userId, products) => buy(userId, products, { shipping: "listo-para-retirar" });

    it("al entregarse la compra, el comprador recibe un solo email que lleva a la reseña", async () => {
      const { user, email } = await loginAs();
      const order = await ready(user._id, product);
      await deliver(order);
      await deliver(order, 409);
      expect(sent).to.have.length(1);
      expect(sent[0].to).to.equal(email);
      expect(sent[0].subject).to.include(product.title);
      expect(sent[0].text).to.include(`https://tienda.example/products/${product._id}#resenas`).and.include(order.code);
    });

    it("con varios productos lleva a la compra y nombra solo los que puede opinar", async () => {
      const { agent, user } = await loginAs();
      const reviewed = await createProduct();
      const off = await createProduct({ status: false });
      const other = await createProduct();
      await buy(user._id, reviewed);
      await agent.put(reviewsUrl(reviewed)).send({ rating: 5 }).expect(200);
      const order = await ready(user._id, [product, reviewed, off, other]);
      await deliver(order);
      expect(sent).to.have.length(1);
      const { text } = sent[0];
      expect(text).to.include(product.title).and.include(other.title).and.include(`https://tienda.example/orders/${order._id}`);
      expect(text).to.not.include(reviewed.title);
      expect(text).to.not.include(off.title);
    });

    it("no se manda si ya opinó de todo, si nada sigue a la venta o si la compra es de una cuenta de la tienda", async () => {
      const { agent, user } = await loginAs();
      await buy(user._id, product);
      await agent.put(reviewsUrl(product)).send({ rating: 3 }).expect(200);
      await deliver(await ready(user._id, product));
      await deliver(await ready(user._id, await createProduct({ status: false })));
      await deliver(await ready(staff.user._id, product));
      expect(sent).to.have.length(0);
    });

    it("si el email falla, la compra queda entregada igual", async () => {
      mailer.send = async () => { throw new Error("sin conexión"); };
      const { user } = await loginAs();
      const order = await ready(user._id, product);
      await deliver(order);
      expect((await Order.findById(order._id).lean()).shipping.status).to.equal("entregado");
    });
  });

  describe("En la tienda", () => {
    const detail = async (agent, item = product) => (await agent.get(`/products/${item._id}`).expect(200)).text;

    it("el detalle muestra el promedio, el reparto por estrellas y el comentario escapado", async () => {
      const first = await buyer(product);
      const second = await buyer(product);
      await first.agent.put(reviewsUrl(product)).send({ rating: 5, comment: "<script>alert(1)</script> bueno" }).expect(200);
      await second.agent.put(reviewsUrl(product)).send({ rating: 4 }).expect(200);
      const html = await detail(request);
      expect(html).to.include("&lt;script&gt;alert(1)").and.not.include("<script>alert(1)");
      const text = visibleText(html);
      expect(text).to.include("4,5").and.to.include("2 reseñas").and.to.include("Ana P.").and.to.include("Compra verificada");
      expect(html).to.not.include(first.email);
    });

    it("el catálogo muestra el puntaje solo en los productos que tienen reseñas", async () => {
      await createProduct();
      const { agent } = await buyer(product);
      await agent.put(reviewsUrl(product)).send({ rating: 4 }).expect(200);
      const html = (await request.get("/products").expect(200)).text;
      expect(html.match(/class="rating"/g)).to.have.length(1);
      expect(visibleText(html)).to.include("4,0");
    });

    it("un producto sin reseñas, también los cargados antes, invita a opinar a quien lo compró", async () => {
      await Product.collection.updateOne({ _id: product._id }, { $unset: { ratingAvg: "", ratingCount: "" } });
      expect(visibleText(await detail(request))).to.include("Todavía no tiene reseñas").and.not.include("NaN");
      const { agent } = await buyer(product);
      expect(await detail(agent)).to.include("data-review-form");
    });

    it("al editar, el comentario vuelve al formulario tal como se escribió", async () => {
      const { agent } = await buyer(product);
      await agent.put(reviewsUrl(product)).send({ rating: 5, comment: "Primer renglón\n\nSegundo renglón" }).expect(200);
      expect(await detail(agent)).to.include(">Primer renglón\n\nSegundo renglón</textarea>");
    });

    it("el formulario aparece solo para quien puede opinar y el resto ve por qué no", async () => {
      const visitor = await detail(request);
      expect(visitor).to.include("compraron y recibieron").and.not.include("data-review-form");
      // Quien llega desde el email sin sesión ingresa y vuelve a la reseña.
      const next = `/products/${product._id}#resenas`;
      expect(visitor).to.include(`href="/login?next=${encodeURIComponent(next)}"`);
      expect((await request.get(`/login?next=${encodeURIComponent(next)}`).expect(200)).text).to.include(`data-next="${next}"`);
      expect(await detail((await loginAs()).agent)).to.include("compraron y recibieron").and.not.include("Ingresá para opinar");
      const waiting = await loginAs();
      await buy(waiting.user._id, product, { shipping: "despachado" });
      expect(await detail(waiting.agent)).to.include("cuando recibas tu compra").and.not.include("data-review-form");
      const admin = await loginAs("admin");
      expect(await detail(admin.agent)).to.not.include("data-review-form");
    });

    it("la compra entregada lleva a opinar de cada producto que sigue a la venta", async () => {
      const off = await createProduct({ status: false });
      const other = await createProduct();
      const { agent, user } = await loginAs();
      const order = await buy(user._id, [product, other, off]);
      await agent.put(reviewsUrl(other)).send({ rating: 5 }).expect(200);
      const html = (await agent.get(`/orders/${order._id}`).expect(200)).text;
      expect(html).to.include(`href="/products/${product._id}#resenas">Dejar una reseña`);
      expect(html).to.include(`href="/products/${other._id}#resenas">Ver tu reseña`);
      expect(html).to.not.include(`href="/products/${off._id}#resenas"`);

      const onTheWay = await buy(user._id, product, { shipping: "despachado" });
      expect((await agent.get(`/orders/${onTheWay._id}`)).text).to.not.include("#resenas");
      const staff = await loginAs("ventas");
      expect((await staff.agent.get(`/orders/${order._id}`)).text).to.not.include("#resenas");
    });
  });
});
