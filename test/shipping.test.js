import { expect } from "chai";
import Cart from "../src/models/cart.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { mailer } from "../src/utils/mailer.js";
import { ShippingInputError, addBusinessDays, readShippingInput, shippingCost } from "../src/utils/shipping.js";
import { DEFAULT_SHIPPING, getShippingSettings } from "../src/services/settings.service.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

const HOME = {
  method: "correo-domicilio",
  name: "Ana Prueba",
  phone: "351 555-0000",
  street: "Av. Colón",
  number: "1234",
  floor: "3 B",
  city: "Córdoba",
  province: "cordoba",
  postalCode: "5000",
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

const fillCart = async (agent, cartId, { price = 20000, quantity = 1, stock = 5 } = {}) => {
  const product = await createProduct({ price, stock });
  await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity }).expect(200);
  return product;
};

// Settings completos para el PUT del panel, a partir de los valores por defecto.
const settingsBody = (changes = {}) => ({
  freeFrom: DEFAULT_SHIPPING.freeFrom,
  pickup: { address: "Av. Siempre Viva 742, CABA", hours: "Lunes a viernes de 10 a 18" },
  methods: structuredClone(DEFAULT_SHIPPING.methods),
  ...changes,
});

const expectInputError = (body, field) => {
  try {
    readShippingInput(body);
  } catch (error) {
    expect(error).to.be.instanceOf(ShippingInputError);
    if (field !== undefined) expect(error.field).to.equal(field);
    return error;
  }
  throw new Error("Se esperaba un error de envío");
};

describe("Envíos", () => {
  describe("datos de entrega", () => {
    it("acepta un envío a domicilio y devuelve solo los campos de esa forma", () => {
      const result = readShippingInput({ shipping: { ...HOME, postalCode: "x5000abc" } });
      expect(result.method.id).to.equal("correo-domicilio");
      expect(result.zone).to.equal("interior");
      expect(result.address).to.deep.equal({ city: "Córdoba", province: "cordoba", postalCode: "X5000ABC", street: "Av. Colón", number: "1234", floor: "3 B" });
    });

    it("a sucursal no guarda calle y el retiro no guarda dirección", () => {
      const branch = readShippingInput({ shipping: { ...HOME, method: "correo-sucursal" } });
      expect(branch.address).to.not.have.property("street");
      const pickup = readShippingInput({ shipping: { ...HOME, method: "retiro-local" } });
      expect(pickup.address).to.equal(null);
      expect(pickup.zone).to.equal(null);
    });

    it("rechaza datos faltantes, campos extra y tipos que no son texto", () => {
      expectInputError({}, "method");
      expectInputError({ shipping: [] }, "method");
      expectInputError({ shipping: { ...HOME, method: "drone" } }, "method");
      expectInputError({ shipping: { ...HOME, cost: 0 } });
      expectInputError({ shipping: { ...HOME, name: { $ne: null } } }, "name");
      expectInputError({ shipping: { ...HOME, street: "" } }, "street");
      expectInputError({ shipping: { ...HOME, province: "narnia" } }, "province");
      expectInputError({ shipping: { ...HOME, postalCode: "12" } }, "postalCode");
      expectInputError({ shipping: { ...HOME, phone: "llamame" } }, "phone");
      expectInputError({ shipping: { ...HOME, notes: "x".repeat(10_000) } }, "notes");
    });

    it("calcula el costo por zona, gratis desde el monto y sin costo al retirar", () => {
      const method = (id) => ({ id, kind: id === "retiro-local" ? "retiro" : "domicilio" });
      const settings = { freeFrom: 100000, methods: DEFAULT_SHIPPING.methods };
      expect(shippingCost(method("correo-domicilio"), "caba", 50000, settings)).to.equal(7900);
      expect(shippingCost(method("andreani-domicilio"), "interior", 50000, settings)).to.equal(15900);
      expect(shippingCost(method("correo-domicilio"), "caba", 99999, settings)).to.equal(7900);
      expect(shippingCost(method("correo-domicilio"), "caba", 100000, settings)).to.equal(0);
      expect(shippingCost(method("retiro-local"), null, 1, settings)).to.equal(0);
      expect(shippingCost(method("correo-domicilio"), "caba", 10 ** 9, { ...settings, freeFrom: 0 })).to.equal(7900);
    });

    it("estima la llegada en días hábiles, sin contar el fin de semana", () => {
      // Viernes 11/12/2026 + 1 día hábil = lunes 14/12.
      expect(addBusinessDays(new Date("2026-12-11T15:00:00Z"), 1).toISOString().slice(0, 10)).to.equal("2026-12-14");
    });
  });

  describe("comprar con envío", () => {
    it("suma el envío que calcula el servidor al total y guarda los datos de entrega", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId, { price: 20000, quantity: 2 });

      const { body } = await agent.post("/api/orders").send({ shipping: HOME, total: 1 }).expect(201);

      expect(body.payload.subtotal).to.equal(40000);
      expect(body.payload.total).to.equal(40000 + 13900);
      expect(body.payload.shipping).to.include({ method: "correo-domicilio", carrier: "correo-argentino", zone: "interior", cost: 13900, status: "pendiente" });
      expect(body.payload.shipping.address).to.include({ street: "Av. Colón", postalCode: "5000" });
    });

    it("un dato mal cargado responde 400 con el campo y no toca el carrito ni el stock", async () => {
      const { agent, cartId } = await loginAs();
      const product = await fillCart(agent, cartId);

      const res = await agent.post("/api/orders").send({ shipping: { ...HOME, postalCode: "abc" } }).expect(400);

      expect(res.body.field).to.equal("postalCode");
      expect((await Cart.findById(cartId).lean()).products).to.have.length(1);
      expect((await Product.findById(product._id).lean()).stock).to.equal(5);
      expect(await Order.countDocuments()).to.equal(0);
    });

    it("sin forma de entrega no hay compra", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      const res = await agent.post("/api/orders").expect(400);
      expect(res.body.field).to.equal("method");
    });

    it("una forma de entrega desactivada en el panel no se puede elegir", async () => {
      const admin = await loginAs("admin");
      const methods = structuredClone(DEFAULT_SHIPPING.methods);
      methods["andreani-domicilio"].enabled = false;
      await admin.agent.put("/api/settings/shipping").send(settingsBody({ methods })).expect(200);

      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      await agent.post("/api/orders").send({ shipping: { ...HOME, method: "andreani-domicilio" } }).expect(400);
      await agent.post("/api/orders").send({ shipping: HOME }).expect(201);
    });

    it("desde el monto configurado el envío es gratis", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId, { price: DEFAULT_SHIPPING.freeFrom });
      const { body } = await agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      expect(body.payload.shipping.cost).to.equal(0);
      expect(body.payload.total).to.equal(DEFAULT_SHIPPING.freeFrom);
    });
  });

  describe("pago y despacho", () => {
    const original = { ...mercadoPago };
    const originalSend = mailer.send;
    let preferences;
    let payments;
    let sent;

    beforeEach(() => {
      process.env.MP_ACCESS_TOKEN = "token-de-tests";
      process.env.APP_URL = "https://tienda.example";
      preferences = [];
      payments = new Map();
      sent = [];
      mercadoPago.createPreference = async (preference) => {
        preferences.push(preference);
        return { id: "pref-1", init_point: "https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-1" };
      };
      mercadoPago.getPayment = async (id) => payments.get(String(id));
      mailer.send = async (message) => { sent.push(message); };
    });

    afterEach(() => {
      Object.assign(mercadoPago, original);
      mailer.send = originalSend;
      delete process.env.MP_ACCESS_TOKEN;
      delete process.env.APP_URL;
    });

    const buyAndPay = async (shipping = HOME) => {
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId, { price: 20000 });
      const { body } = await buyer.agent.post("/api/orders").send({ shipping }).expect(201);
      const order = body.payload;
      payments.set("555", { id: 555, status: "approved", status_detail: "accredited", payment_method_id: "visa", external_reference: order._id, transaction_amount: order.total });
      await buyer.agent.get(`/orders/${order._id}/pago?payment_id=555`).expect(303);
      await settle();
      return { buyer, order };
    };

    it("Mercado Pago cobra el envío como una línea más y el pago aprobado lo pasa a preparando", async () => {
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId, { price: 20000 });
      const { body } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      await buyer.agent.post(`/api/orders/${body.payload._id}/pay`).expect(201);

      const lines = preferences[0].items;
      expect(lines.at(-1)).to.include({ id: "envio", title: "Envío: Correo Argentino a domicilio", quantity: 1, unit_price: 13900 });
      expect(lines.reduce((sum, line) => sum + line.unit_price * line.quantity, 0)).to.equal(body.payload.total);

      payments.set("555", { id: 555, status: "approved", payment_method_id: "visa", external_reference: body.payload._id, transaction_amount: body.payload.total });
      await buyer.agent.get(`/orders/${body.payload._id}/pago?payment_id=555`).expect(303);
      const paid = await Order.findById(body.payload._id).lean();
      expect(paid.status).to.equal("pagada");
      expect(paid.shipping.status).to.equal("preparando");
      expect(paid.shipping.events.map((event) => event.status)).to.deep.equal(["preparando"]);
    });

    it("un pago por el monto sin el envío no aprueba la compra", async () => {
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId, { price: 20000 });
      const { body } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      payments.set("556", { id: 556, status: "approved", external_reference: body.payload._id, transaction_amount: 20000 });
      await buyer.agent.get(`/orders/${body.payload._id}/pago?payment_id=556`);
      expect((await Order.findById(body.payload._id).lean()).status).to.equal("pendiente");
    });

    it("el email de compra confirmada dice cómo y dónde llega", async () => {
      await buyAndPay();
      const paidEmail = sent.find((message) => message.subject.includes("confirmada"));
      // Intl separa el signo con un espacio que no se corta.
      const text = paidEmail.text.replace(/\u00a0/g, " ");
      expect(text).to.include("Envío (Correo Argentino a domicilio): $ 13.900");
      expect(text).to.include("Av. Colón 1234, 3 B, Córdoba (5000), Córdoba");
    });

    it("solo el administrador avanza el envío", async () => {
      const { buyer, order } = await buyAndPay();
      await request.patch(`/api/orders/${order._id}/shipping`).send({ status: "despachado", trackingNumber: "AB123456789AR" }).expect(401);
      await buyer.agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "despachado", trackingNumber: "AB123456789AR" }).expect(403);
    });

    it("despachar pide el número de seguimiento, avisa por email una vez y después se marca entregado", async () => {
      const { order } = await buyAndPay();
      const admin = await loginAs("admin");
      const url = `/api/orders/${order._id}/shipping`;
      sent = [];

      await admin.agent.patch(url).send({ status: "despachado" }).expect(400);
      await admin.agent.patch(url).send({ status: "despachado", trackingNumber: { $ne: null } }).expect(400);
      await admin.agent.patch(url).send({ status: "entregado" }).expect(409);
      const res = await admin.agent.patch(url).send({ status: "despachado", trackingNumber: " ab123456789ar " }).expect(200);
      expect(res.body.payload.shipping).to.include({ status: "despachado", trackingNumber: "AB123456789AR" });
      // Un segundo clic no lo repite ni manda otro email.
      await admin.agent.patch(url).send({ status: "despachado", trackingNumber: "ZZ999999999AR" }).expect(409);
      await settle();
      const shippedEmails = sent.filter((message) => message.subject.startsWith("Despachamos"));
      expect(shippedEmails).to.have.length(1);
      expect(shippedEmails[0].text).to.include("AB123456789AR");

      await admin.agent.patch(url).send({ status: "entregado" }).expect(200);
      const delivered = await Order.findById(order._id).lean();
      expect(delivered.shipping.trackingNumber).to.equal("AB123456789AR");
      expect(delivered.shipping.events.map((event) => event.status)).to.deep.equal(["preparando", "despachado", "entregado"]);
    });

    it("dos despachos a la vez aplican uno solo", async () => {
      const { order } = await buyAndPay();
      const admin = await loginAs("admin");
      const url = `/api/orders/${order._id}/shipping`;
      const results = await Promise.all([
        admin.agent.patch(url).send({ status: "despachado", trackingNumber: "AA111111111AR" }),
        admin.agent.patch(url).send({ status: "despachado", trackingNumber: "BB222222222AR" }),
      ]);
      expect(results.map((res) => res.status).sort()).to.deep.equal([200, 409]);
      expect((await Order.findById(order._id).lean()).shipping.events).to.have.length(2);
    });

    it("el retiro en el local no se despacha: se avisa que está listo con la dirección del local", async () => {
      const admin = await loginAs("admin");
      await admin.agent.put("/api/settings/shipping").send(settingsBody()).expect(200);
      const { order } = await buyAndPay(PICKUP.shipping);
      sent = [];
      const url = `/api/orders/${order._id}/shipping`;

      await admin.agent.patch(url).send({ status: "despachado", trackingNumber: "AB123456789AR" }).expect(409);
      await admin.agent.patch(url).send({ status: "listo-para-retirar" }).expect(200);
      await settle();
      expect(sent[0].subject).to.include("lista para retirar");
      expect(sent[0].text).to.include("Av. Siempre Viva 742, CABA").and.include("Lunes a viernes de 10 a 18");
    });

    it("no se despacha una compra sin pagar, con arrepentimiento o anterior a los envíos", async () => {
      const admin = await loginAs("admin");
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId);
      const { body } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      const dispatch = { status: "despachado", trackingNumber: "AB123456789AR" };
      await admin.agent.patch(`/api/orders/${body.payload._id}/shipping`).send(dispatch).expect(409);

      const { order } = await buyAndPay();
      await Order.updateOne({ _id: order._id }, { "withdrawal.code": "ARR-TEST01" });
      await admin.agent.patch(`/api/orders/${order._id}/shipping`).send(dispatch).expect(409);

      await Order.updateOne({ _id: order._id }, { $unset: { shipping: 1, withdrawal: 1 } });
      await admin.agent.patch(`/api/orders/${order._id}/shipping`).send(dispatch).expect(409);
      await admin.agent.patch("/api/orders/no-es-un-id/shipping").send(dispatch).expect(404);
      await admin.agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "volando" }).expect(400);
    });
  });

  describe("tarifas desde el panel", () => {
    it("solo el administrador las lee y las cambia", async () => {
      await request.get("/api/settings/shipping").expect(401);
      const buyer = await loginAs();
      await buyer.agent.put("/api/settings/shipping").send(settingsBody()).expect(403);
    });

    it("valida montos, campos y que quede al menos una forma activa", async () => {
      const { agent } = await loginAs("admin");
      const put = (body) => agent.put("/api/settings/shipping").send(body);
      const methods = () => structuredClone(DEFAULT_SHIPPING.methods);

      await put(settingsBody({ freeFrom: -1 })).expect(400);
      await put(settingsBody({ freeFrom: "$ 1.000" })).expect(400);
      await put({ ...settingsBody(), extra: true }).expect(400);
      const negative = methods();
      negative["correo-domicilio"].rates.caba = -5;
      await put(settingsBody({ methods: negative })).expect(400);
      const injected = methods();
      injected["correo-domicilio"].rates.caba = { $gt: 0 };
      await put(settingsBody({ methods: injected })).expect(400);
      const missingZone = methods();
      delete missingZone["andreani-domicilio"].rates.interior;
      await put(settingsBody({ methods: missingZone })).expect(400);
      const none = methods();
      Object.values(none).forEach((method) => { method.enabled = false; });
      await put(settingsBody({ methods: none })).expect(400);
      await put(settingsBody({ pickup: { address: "x".repeat(10_000) } })).expect(400);
      expect((await getShippingSettings()).freeFrom).to.equal(DEFAULT_SHIPPING.freeFrom);
    });

    it("una tarifa nueva se aplica a las compras nuevas, no a las hechas", async () => {
      const admin = await loginAs("admin");
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId);
      const { body: before } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);

      const methods = structuredClone(DEFAULT_SHIPPING.methods);
      methods["correo-domicilio"].rates.interior = 20000;
      await admin.agent.put("/api/settings/shipping").send(settingsBody({ methods, freeFrom: 0 })).expect(200);

      await fillCart(buyer.agent, buyer.cartId);
      const { body: after } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      expect(after.payload.shipping.cost).to.equal(20000);
      expect((await Order.findById(before.payload._id).lean()).shipping.cost).to.equal(13900);
    });
  });

  describe("vistas", () => {
    it("el checkout ofrece las formas activas y propone los datos de la última compra, escapados", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      await agent.post("/api/orders").send({ shipping: { ...HOME, name: "<script>alert(1)</script>" } }).expect(201);
      await fillCart(agent, cartId);

      const page = await agent.get("/checkout").expect(200);
      expect(page.text).to.include("Correo Argentino a domicilio").and.include("Andreani a domicilio").and.include("Retiro en el local");
      expect(page.text).to.include('data-cost-interior="13900"');
      expect(page.text).to.match(/value="correo-domicilio"[^>]*checked/);
      expect(page.text).to.include("&lt;script&gt;alert(1)&lt;/script&gt;").and.not.include("<script>alert(1)");
      expect(page.text).to.match(/<option value="cordoba" data-zone="interior" selected>/);
    });

    it("el detalle muestra el seguimiento y el número para copiar; el comprador no ve las acciones del panel", async () => {
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId);
      const { body } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      await Order.updateOne({ _id: body.payload._id }, {
        status: "pagada",
        "shipping.status": "despachado",
        "shipping.trackingNumber": "AB123456789AR",
        "shipping.events": [{ status: "preparando", at: new Date() }, { status: "despachado", at: new Date() }],
      });

      const page = await buyer.agent.get(`/orders/${body.payload._id}`).expect(200);
      expect(page.text).to.include("En camino").and.include("Despachada con Correo Argentino");
      expect(page.text).to.include('data-copy="AB123456789AR"').and.include("Llega entre el");
      expect(page.text).to.include('aria-current="step"');
      expect(page.text).to.not.include("data-ship-action");

      const admin = await loginAs("admin");
      const adminPage = await admin.agent.get(`/orders/${body.payload._id}`).expect(200);
      expect(adminPage.text).to.include('data-ship-action="entregado"').and.not.include('data-ship-action="despachado"');
    });

    it("una compra anterior a los envíos sigue mostrando el envío a coordinar", async () => {
      const buyer = await loginAs();
      const product = await createProduct();
      const old = await Order.create({
        code: "TG-0000OLD1", user: buyer.user._id, status: "pagada", total: 100,
        items: [{ product: product._id, title: "Viejo", price: 100, quantity: 1 }],
      });
      const page = await buyer.agent.get(`/orders/${old._id}`).expect(200);
      expect(page.text).to.include("A coordinar").and.not.include("ship-track");
      const list = await buyer.agent.get("/orders").expect(200);
      expect(list.text).to.include("TG-0000OLD1");
    });

    it("el panel de envíos lista la cola de despacho y solo lo ve el administrador", async () => {
      const buyer = await loginAs();
      await fillCart(buyer.agent, buyer.cartId);
      const { body } = await buyer.agent.post("/api/orders").send({ shipping: HOME }).expect(201);
      await Order.updateOne({ _id: body.payload._id }, { status: "pagada", "shipping.status": "preparando" });

      await buyer.agent.get("/admin/envios").expect(403);
      const admin = await loginAs("admin");
      const page = await admin.agent.get("/admin/envios").expect(200);
      expect(page.text).to.include(body.payload.code).and.include("Av. Colón 1234, 3 B, Córdoba (5000), Córdoba");
      expect(page.text).to.include('name="rate-interior"');
    });
  });
});
