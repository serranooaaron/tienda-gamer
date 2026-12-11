import { expect } from "chai";
import mongoose from "mongoose";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;

// Compra un producto con la cuenta dada y devuelve la orden (pendiente de pago).
const buy = async ({ agent, cartId }, overrides = {}) => {
  const product = await createProduct({ price: 2500, stock: 5, ...overrides });
  await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
  const { body } = await agent.post("/api/orders").send(PICKUP).expect(201);
  return { order: body.payload, product };
};

describe("Botón de arrepentimiento", () => {
  const originalSend = mailer.send;
  let sent;
  beforeEach(() => {
    sent = [];
    mailer.send = async (message) => { sent.push(message); };
  });
  afterEach(() => { mailer.send = originalSend; });

  it("la página es pública y, sin sesión, pide ingresar para elegir la compra", async () => {
    const page = await request.get("/arrepentimiento").expect(200);
    expect(page.text).to.include("Botón de arrepentimiento").and.include("10 días corridos");
    expect(page.text).to.include('href="/login?next=/arrepentimiento"');
    await request.post("/api/orders/000000000000000000000000/arrepentimiento").expect(401);
  });

  it("una compra pendiente se cancela en el acto, devuelve el stock y da un número de trámite", async () => {
    const user = await loginAs();
    const { order, product } = await buy(user);
    expect((await Product.findById(product._id).lean()).stock).to.equal(3);

    const page = await user.agent.get("/arrepentimiento").expect(200);
    expect(page.text).to.include(order.code).and.include("Pendiente de pago");

    const { body } = await user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({ reason: "  Me equivoqué de modelo  " }).expect(201);
    expect(body.payload.code).to.match(/^ARR-[0-9A-F]{8}$/);
    expect(body.payload).to.include({ cancelled: true, orderCode: order.code });

    const saved = await Order.findById(order._id).lean();
    expect(saved.status).to.equal("cancelada");
    expect(saved.cancelReason).to.equal("arrepentimiento");
    expect(saved.withdrawal).to.include({ code: body.payload.code, reason: "Me equivoqué de modelo" });
    expect((await Product.findById(product._id).lean()).stock).to.equal(5);

    // Constancia por email con el número de trámite.
    expect(sent).to.have.length(1);
    expect(sent[0].to).to.equal(user.email);
    expect(sent[0].subject).to.include(body.payload.code);
    expect(sent[0].text).to.include("volvieron al stock");
  });

  it("una compra pagada queda pagada y marcada para el reintegro, y se ve en el detalle y en el panel de ventas", async () => {
    const user = await loginAs();
    const { order } = await buy(user);
    await Order.updateOne({ _id: order._id }, { $set: { status: "pagada" } });

    const { body } = await user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({}).expect(201);
    expect(body.payload.cancelled).to.equal(false);
    const saved = await Order.findById(order._id).lean();
    expect(saved.status).to.equal("pagada");
    expect(saved.withdrawal.reason).to.equal(null);
    expect(sent[0].text).to.include("reintegro");

    const detail = await user.agent.get(`/orders/${order._id}`).expect(200);
    expect(detail.text).to.include(body.payload.code).and.include("gestionar el reintegro");
    const again = await user.agent.get("/arrepentimiento").expect(200);
    expect(again.text).to.include("Tus pedidos").and.include(body.payload.code);

    const admin = await loginAs("admin");
    const sales = await admin.agent.get("/admin/ventas").expect(200);
    expect(sales.text).to.include(`title="Trámite ${body.payload.code}"`);
  });

  it("dos envíos a la vez registran un solo trámite", async () => {
    const user = await loginAs();
    const { order } = await buy(user);
    const results = await Promise.all([1, 2].map(() => user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({})));
    expect(results.map((res) => res.status).sort()).to.deep.equal([201, 409]);
    const conflict = results.find((res) => res.status === 409);
    const created = results.find((res) => res.status === 201);
    expect(conflict.body.code).to.equal(created.body.payload.code);
    expect(sent).to.have.length(1);
  });

  it("no deja revocar compras ajenas, canceladas, viejas ni ids inválidos, sin cambiar nada", async () => {
    const owner = await loginAs();
    const { order } = await buy(owner);
    const other = await loginAs();

    await other.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({}).expect(404);
    await owner.agent.post("/api/orders/no-es-un-id/arrepentimiento").send({}).expect(404);
    expect((await Order.findById(order._id).lean()).withdrawal?.code ?? null).to.equal(null);

    await Order.updateOne({ _id: order._id }, { $set: { status: "cancelada" } });
    const cancelled = await owner.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({}).expect(409);
    expect(cancelled.body.message).to.include("ya está cancelada");

    const old = (await buy(owner)).order;
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(old._id)) }, { $set: { createdAt: new Date(Date.now() - 31 * DAY) } });
    const late = await owner.agent.post(`/api/orders/${old._id}/arrepentimiento`).send({}).expect(409);
    expect(late.body.message).to.include("Pasaron más de 30 días");
    // Una compra de hace 29 días todavía se puede revocar.
    const recent = (await buy(owner)).order;
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(recent._id)) }, { $set: { createdAt: new Date(Date.now() - 29 * DAY) } });
    await owner.agent.post(`/api/orders/${recent._id}/arrepentimiento`).send({}).expect(201);
  });

  it("rechaza motivos que no son texto, demasiado largos o con operadores", async () => {
    const user = await loginAs();
    const { order } = await buy(user);
    for (const reason of [{ $gt: "" }, ["a"], 123, "x".repeat(501)]) {
      const res = await user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({ reason }).expect(400);
      expect(res.body.message, JSON.stringify(reason).slice(0, 40)).to.match(/tiene que ser un texto|hasta 500 caracteres/);
    }
    expect((await Order.findById(order._id).lean()).status).to.equal("pendiente");
    await user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({ reason: "x".repeat(500) }).expect(201);
  });

  it("un email que falla no deshace el pedido: el número igual se muestra", async () => {
    mailer.send = async () => { throw new Error("Brevo caído"); };
    const user = await loginAs();
    const { order } = await buy(user);
    const { body } = await user.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({}).expect(201);
    expect((await Order.findById(order._id).lean()).withdrawal.code).to.equal(body.payload.code);
  });
});
