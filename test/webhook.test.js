import crypto from "node:crypto";
import { expect } from "chai";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { ORDER_TTL_MINUTES, expireStaleOrders } from "../src/services/payments.service.js";
import { manifestFor } from "../src/utils/webhookSignature.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

// Clave de los tests, generada en cada corrida: en el código no queda ninguna fija.
const SECRET = crypto.randomBytes(24).toString("hex");
const original = { ...mercadoPago };
let payments;
let preferences;

// Firma un aviso como lo hace Mercado Pago.
const signed = (dataId, { secret = SECRET, requestId = crypto.randomUUID(), ts = String(Date.now()) } = {}) => {
  const v1 = crypto.createHmac("sha256", secret).update(manifestFor({ dataId, requestId, ts })).digest("hex");
  return request
    .post(`/api/payments/webhook?data.id=${dataId}&type=payment`)
    .set("x-signature", `ts=${ts},v1=${v1}`)
    .set("x-request-id", requestId)
    .send({ action: "payment.updated", type: "payment", data: { id: dataId } });
};

const buyOne = async () => {
  const { agent, cartId } = await loginAs();
  const product = await createProduct({ price: 1500, stock: 3 });
  await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
  const { body } = await agent.post("/api/orders").send(PICKUP).expect(201);
  return { agent, order: body.payload, product };
};

const payment = (order, overrides = {}) => ({
  id: 555,
  status: "approved",
  status_detail: "accredited",
  payment_method_id: "visa",
  external_reference: order._id,
  transaction_amount: order.total,
  ...overrides,
});

const stockOf = async (product) => (await Product.findById(product._id).lean()).stock;
const statusOf = async (order) => (await Order.findById(order._id).lean()).status;

describe("Avisos de Mercado Pago y vencimiento de órdenes", () => {
  beforeEach(() => {
    process.env.MP_ACCESS_TOKEN = "token-de-tests";
    process.env.MP_WEBHOOK_SECRET = SECRET;
    payments = new Map();
    preferences = [];
    mercadoPago.getPayment = async (id) => {
      if (!payments.has(String(id))) throw new Error("pago inexistente");
      return payments.get(String(id));
    };
    mercadoPago.createPreference = async (preference) => {
      preferences.push(preference);
      return { id: "pref-1", init_point: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-1" };
    };
  });

  afterEach(() => {
    Object.assign(mercadoPago, original);
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.MP_WEBHOOK_SECRET;
    delete process.env.APP_URL;
  });

  describe("firma", () => {
    it("sin firma, con firma de otra clave o de otro pago, responde 401 y no toca nada", async () => {
      const { order } = await buyOne();
      payments.set("555", payment(order));

      await request.post("/api/payments/webhook?data.id=555&type=payment").send({ type: "payment" }).expect(401);
      await signed("555", { secret: "otra-clave" }).expect(401);
      // Firma válida para el pago 1 usada para avisar del 555.
      const requestId = crypto.randomUUID();
      const ts = String(Date.now());
      const v1 = crypto.createHmac("sha256", SECRET).update(manifestFor({ dataId: "1", requestId, ts })).digest("hex");
      await request
        .post("/api/payments/webhook?data.id=555&type=payment")
        .set("x-signature", `ts=${ts},v1=${v1}`)
        .set("x-request-id", requestId)
        .expect(401);
      await request.post("/api/payments/webhook?data.id=555").set("x-signature", "ts=1,v1=zz").expect(401);

      expect(await statusOf(order)).to.equal("pendiente");
    });

    it("sin la clave configurada rechaza todos los avisos", async () => {
      delete process.env.MP_WEBHOOK_SECRET;
      const { order } = await buyOne();
      payments.set("555", payment(order));
      await signed("555").expect(401);
      expect(await statusOf(order)).to.equal("pendiente");
    });
  });

  describe("avisos válidos", () => {
    it("un pago aprobado marca la orden como pagada aunque el comprador no vuelva a la tienda", async () => {
      const { order } = await buyOne();
      payments.set("555", payment(order));
      const res = await signed("555").expect(200);
      expect(res.body.result).to.equal("aplicado");
      const stored = await Order.findById(order._id).lean();
      expect(stored.status).to.equal("pagada");
      expect(stored.payment).to.include({ id: "555", status: "approved", method: "visa" });
    });

    it("el mismo aviso varias veces, incluso a la vez, aplica el cambio una sola vez", async () => {
      const { order, product } = await buyOne();
      payments.set("555", payment(order, { status: "refunded" }));
      await Promise.all([signed("555"), signed("555"), signed("555")]);
      // El stock reservado (2) vuelve una sola vez: 3 - 2 + 2 = 3.
      expect(await stockOf(product)).to.equal(3);
      expect(await statusOf(order)).to.equal("cancelada");
    });

    it("un reintegro de una orden pagada la cancela y devuelve el stock", async () => {
      const { order, product } = await buyOne();
      payments.set("555", payment(order));
      await signed("555").expect(200);
      expect(await stockOf(product)).to.equal(1);

      payments.set("555", payment(order, { status: "refunded" }));
      await signed("555").expect(200);
      const stored = await Order.findById(order._id).lean();
      expect(stored).to.include({ status: "cancelada", cancelReason: "pago refunded" });
      expect(await stockOf(product)).to.equal(3);
    });

    it("un rechazo deja la orden pendiente para reintentar, y un aviso tardío no deshace un pago", async () => {
      const { order } = await buyOne();
      payments.set("555", payment(order, { status: "rejected" }));
      await signed("555").expect(200);
      expect(await statusOf(order)).to.equal("pendiente");

      payments.set("556", payment(order, { id: 556 }));
      await signed("556").expect(200);
      payments.set("555", payment(order, { status: "rejected" }));
      await signed("555").expect(200);
      expect(await statusOf(order)).to.equal("pagada");
    });

    it("ignora avisos que no son de pagos y pagos de otra tienda, sin error", async () => {
      payments.set("777", { id: 777, status: "approved", external_reference: "otra-cosa" });
      const other = await signed("777").expect(200);
      expect(other.body.result).to.equal("sin orden");

      const requestId = crypto.randomUUID();
      const ts = String(Date.now());
      const v1 = crypto.createHmac("sha256", SECRET).update(manifestFor({ dataId: "123", requestId, ts })).digest("hex");
      const merchantOrder = await request
        .post("/api/payments/webhook?data.id=123&type=merchant_order")
        .set("x-signature", `ts=${ts},v1=${v1}`)
        .set("x-request-id", requestId)
        .expect(200);
      expect(merchantOrder.body.result).to.equal("ignorado");
    });

    it("si la API de Mercado Pago falla responde 500 para que Mercado Pago reintente", async () => {
      await buyOne();
      await signed("999").expect(500);
    });

    it("un pago aprobado que no coincide con el total no marca la orden como pagada", async () => {
      const { order } = await buyOne();
      payments.set("555", payment(order, { transaction_amount: 1 }));
      await signed("555").expect(500);
      expect(await statusOf(order)).to.equal("pendiente");
    });
  });

  describe("vencimiento", () => {
    const age = (order, minutes) => Order.collection.updateOne({ _id: Order.castObject({ _id: order._id })._id }, { $set: { createdAt: new Date(Date.now() - minutes * 60 * 1000) } });

    it("las órdenes sin pagar vencen después del plazo y devuelven el stock una vez", async () => {
      const { order, product } = await buyOne();
      const fresh = await buyOne();
      await age(order, ORDER_TTL_MINUTES + 1);

      const [first, second] = await Promise.all([expireStaleOrders(), expireStaleOrders()]);
      expect(first + second).to.equal(1);
      expect(await statusOf(order)).to.equal("cancelada");
      expect(await stockOf(product)).to.equal(3);
      expect(await statusOf(fresh.order)).to.equal("pendiente");
    });

    it("el detalle explica la reserva y por qué se canceló una compra vencida", async () => {
      const { agent, order } = await buyOne();
      expect((await agent.get(`/orders/${order._id}`).expect(200)).text).to.include("Reservamos tus productos por 2 horas");
      await age(order, ORDER_TTL_MINUTES + 1);
      await expireStaleOrders();
      const detail = await agent.get(`/orders/${order._id}`).expect(200);
      expect(detail.text).to.include("Venció sin pagarse");
      expect(detail.text).to.not.include("data-pay-order");
    });

    it("un pago en proceso espera más, y las órdenes pagadas no vencen", async () => {
      const inProcess = await buyOne();
      const paid = await buyOne();
      await Order.updateOne({ _id: inProcess.order._id }, { "payment.status": "in_process" });
      await Order.updateOne({ _id: paid.order._id }, { status: "pagada" });
      await age(inProcess.order, ORDER_TTL_MINUTES + 1);
      await age(paid.order, 10 * 24 * 60);

      await expireStaleOrders();
      expect(await statusOf(inProcess.order)).to.equal("pendiente");
      expect(await statusOf(paid.order)).to.equal("pagada");

      await age(inProcess.order, 4 * 24 * 60);
      await expireStaleOrders();
      expect(await statusOf(inProcess.order)).to.equal("cancelada");
    });

    it("no deja pagar una orden vencida y la cancela en ese momento", async () => {
      const { agent, order, product } = await buyOne();
      await age(order, ORDER_TTL_MINUTES + 1);
      const res = await agent.post(`/api/orders/${order._id}/pay`).expect(409);
      expect(res.body.message).to.include("venció");
      expect(await stockOf(product)).to.equal(3);
      expect(preferences).to.have.length(0);
    });

    it("el pago vence con la orden y, con https, Mercado Pago avisa al webhook", async () => {
      process.env.APP_URL = "https://tienda.example";
      const { agent, order } = await buyOne();
      await agent.post(`/api/orders/${order._id}/pay`).expect(201);
      const [preference] = preferences;
      expect(preference.expires).to.equal(true);
      expect(new Date(preference.expiration_date_to) - new Date(preference.expiration_date_from)).to.equal(ORDER_TTL_MINUTES * 60 * 1000);
      expect(preference.notification_url).to.equal("https://tienda.example/api/payments/webhook");
      expect(preference.back_urls.success).to.equal(`https://tienda.example/orders/${order._id}/pago`);
      expect(preference.auto_return).to.equal("approved");
    });
  });
});
