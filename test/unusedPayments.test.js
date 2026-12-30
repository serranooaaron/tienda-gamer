import { expect } from "chai";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { ORDER_TTL_MINUTES, expireStaleOrders, handleNotification } from "../src/services/payments.service.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

const originalApi = { ...mercadoPago };
const originalSend = mailer.send;
let payments;
let mails;

const buy = async () => {
  const session = await loginAs();
  const product = await createProduct({ price: 1500, stock: 3 });
  await session.agent.post(`/api/carts/${session.cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
  const { body } = await session.agent.post("/api/orders").send(PICKUP).expect(201);
  return { ...session, order: body.payload, product };
};

// Mercado Pago avisa que cambió un pago de la compra.
const notify = (order, id, status, extra = {}) => {
  payments.set(String(id), {
    id, status, status_detail: "x", payment_method_id: "visa", external_reference: String(order._id), transaction_amount: order.total, ...extra,
  });
  return handleNotification({ type: "payment", paymentId: String(id) });
};
const stored = (order) => Order.findById(order._id).lean();
const stockOf = async (product) => (await Product.findById(product._id).lean()).stock;
const age = (order, minutes) => Order.collection.updateOne({ code: order.code }, { $set: { createdAt: new Date(Date.now() - minutes * 60 * 1000) } });
const expire = async (order) => {
  await age(order, ORDER_TTL_MINUTES + 1);
  await expireStaleOrders();
};
// Los emails salen después de responder: se espera hasta que aparezcan.
const waitForMails = async (count) => {
  for (let i = 0; i < 100 && mails.length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  return mails;
};
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\u00a0/g, " ").replace(/\s+/g, " ");

describe("Varios pagos para una misma compra", () => {
  beforeEach(() => {
    process.env.MP_ACCESS_TOKEN = "token-de-tests";
    payments = new Map();
    mails = [];
    mercadoPago.getPayment = async (id) => payments.get(String(id));
    mailer.send = async (mail) => { mails.push(mail); };
  });
  afterEach(() => {
    Object.assign(mercadoPago, originalApi);
    mailer.send = originalSend;
    delete process.env.MP_ACCESS_TOKEN;
  });

  describe("intentos viejos", () => {
    for (const status of ["cancelled", "refunded", "charged_back"]) {
      it(`un intento anterior que pasa a "${status}" no cancela la compra pagada con otro pago`, async () => {
        const { order, product } = await buy();
        await notify(order, 1, "pending");
        await notify(order, 2, "approved");
        await notify(order, 1, status);
        const after = await stored(order);
        expect(after.status).to.equal("pagada");
        expect(after.payment).to.include({ id: "2", status: "approved" });
        expect(await stockOf(product)).to.equal(1);
      });
    }

    it("el reintegro del pago que sí pagó la compra la cancela y devuelve el stock una vez", async () => {
      const { order, product } = await buy();
      await notify(order, 1, "pending");
      await notify(order, 2, "approved");
      await Promise.all([notify(order, 2, "refunded"), notify(order, 2, "refunded")]);
      expect((await stored(order)).status).to.equal("cancelada");
      expect(await stockOf(product)).to.equal(3);
    });

    it("un intento cancelado deja la compra pendiente y se puede pagar con otro medio", async () => {
      const { order, product } = await buy();
      await notify(order, 1, "cancelled");
      expect((await stored(order)).status).to.equal("pendiente");
      expect(await stockOf(product)).to.equal(1);
      await notify(order, 2, "approved");
      expect((await stored(order)).status).to.equal("pagada");
    });

    it("con el intento cancelado, la compra vence en su plazo normal", async () => {
      const { order, product } = await buy();
      await notify(order, 1, "pending");
      await notify(order, 1, "cancelled");
      await expire(order);
      expect(await stored(order)).to.include({ status: "cancelada", cancelReason: "vencida" });
      expect(await stockOf(product)).to.equal(3);
    });

    it("un rechazo no tapa otro pago que sigue en proceso: la compra lo espera", async () => {
      const { order } = await buy();
      await notify(order, 1, "in_process");
      await notify(order, 2, "rejected");
      expect((await stored(order)).payment).to.include({ id: "1", status: "in_process" });
      await expire(order);
      expect((await stored(order)).status).to.equal("pendiente");
      await notify(order, 1, "approved");
      expect((await stored(order)).status).to.equal("pagada");
    });
  });

  describe("pagos para reintegrar", () => {
    it("un pago aprobado de una compra cancelada queda registrado, sin revivirla", async () => {
      const { order, product } = await buy();
      await expire(order);
      await notify(order, 7, "approved");
      const after = await stored(order);
      expect(after.status).to.equal("cancelada");
      expect(after.unusedPayments).to.have.length(1);
      expect(after.unusedPayments[0]).to.include({ id: "7", amount: order.total, method: "visa", reason: "compra-cancelada", status: "por-reintegrar" });
      expect(await stockOf(product)).to.equal(3);
    });

    it("un segundo pago aprobado se registra como duplicado y la compra sigue con el primero", async () => {
      const { order, product } = await buy();
      await notify(order, 1, "approved");
      await notify(order, 2, "approved");
      const after = await stored(order);
      expect(after.status).to.equal("pagada");
      expect(after.payment.id).to.equal("1");
      expect(after.unusedPayments.map(({ id, reason }) => ({ id, reason }))).to.deep.equal([{ id: "2", reason: "pago-duplicado" }]);
      expect(await stockOf(product)).to.equal(1);
    });

    it("dos pagos aprobados a la vez: uno paga la compra y el otro queda para reintegrar", async () => {
      const { order } = await buy();
      await Promise.all([notify(order, 1, "approved"), notify(order, 2, "approved")]);
      const after = await stored(order);
      expect(after.status).to.equal("pagada");
      expect(after.unusedPayments).to.have.length(1);
      expect([after.payment.id, after.unusedPayments[0].id].sort()).to.deep.equal(["1", "2"]);
    });

    it("el aviso repetido del pago que ya pagó la compra no registra nada", async () => {
      const { order } = await buy();
      await notify(order, 1, "approved");
      await Promise.all([notify(order, 1, "approved"), notify(order, 1, "approved")]);
      expect((await stored(order)).unusedPayments).to.deep.equal([]);
    });

    it("avisa una sola vez a quien compró, a ventas y al administrador", async () => {
      const admin = await loginAs("admin");
      const sales = await loginAs("ventas");
      const { order, user } = await buy();
      await expire(order);
      mails.length = 0;
      await Promise.all([notify(order, 7, "approved"), notify(order, 7, "approved"), notify(order, 7, "approved")]);
      await waitForMails(3);
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect((await stored(order)).unusedPayments).to.have.length(1);
      expect(mails.map((mail) => mail.to).sort()).to.deep.equal([admin.user.email, sales.user.email, user.email].sort());
      const toBuyer = mails.find((mail) => mail.to === user.email);
      expect(toBuyer.text).to.include("te lo vamos a devolver");
      const toStaff = mails.find((mail) => mail.to === sales.user.email);
      expect(toStaff.subject).to.include("Pago para reintegrar").and.include(order.code);
      expect(toStaff.text).to.include("7");
    });

    it("si el email falla, el pago queda igual en el panel", async () => {
      const { order } = await buy();
      await expire(order);
      mailer.send = async () => { throw new Error("sin servicio"); };
      expect(await notify(order, 7, "approved")).to.equal("aplicado");
      expect((await stored(order)).unusedPayments).to.have.length(1);
    });

    it("al reintegrarlo en Mercado Pago sale de la lista y la compra pagada no cambia", async () => {
      const { order, product } = await buy();
      await notify(order, 1, "approved");
      await notify(order, 2, "approved");
      await notify(order, 2, "refunded");
      const after = await stored(order);
      expect(after.status).to.equal("pagada");
      expect(after.unusedPayments[0].status).to.equal("reintegrado");
      expect(after.unusedPayments[0].refundedAt).to.be.an.instanceOf(Date);
      expect(await stockOf(product)).to.equal(1);
    });

    it("la vuelta del comprador también registra el pago de una compra cancelada y se lo cuenta", async () => {
      const { agent, order } = await buy();
      await expire(order);
      payments.set("7", { id: 7, status: "approved", payment_method_id: "visa", external_reference: String(order._id), transaction_amount: order.total });
      await agent.get(`/orders/${order._id}/pago?payment_id=7`).expect(303);
      const page = plain((await agent.get(`/orders/${order._id}?pago=1`).expect(200)).text);
      expect(page).to.include("Mercado Pago aprobó un pago de $ 3.000 cuando la compra ya estaba cancelada").and.include("Te lo vamos a devolver");
    });
  });

  describe("panel y permisos", () => {
    it("ventas ve los pagos para reintegrar con el número de pago; al devolverlos, desaparecen", async () => {
      const staff = await loginAs("ventas");
      const empty = plain((await staff.agent.get("/admin/ventas").expect(200)).text);
      expect(empty).to.not.include("Pagos para reintegrar");
      const { order } = await buy();
      await expire(order);
      await notify(order, 987654, "approved");
      const page = (await staff.agent.get("/admin/ventas").expect(200)).text;
      expect(page).to.include("Pagos para reintegrar").and.include("987654").and.include(`href="/orders/${order._id}"`);
      const detail = plain((await staff.agent.get(`/orders/${order._id}`).expect(200)).text);
      expect(detail).to.include("Devolvé el pago N.º 987654");
      await notify(order, 987654, "refunded");
      expect((await staff.agent.get("/admin/ventas").expect(200)).text).to.not.include("Pagos para reintegrar");
      expect(plain((await staff.agent.get(`/orders/${order._id}`).expect(200)).text)).to.include("ya se reintegró");
    });

    it("quien no compró no ve la compra ni el pago, y sin sesión no se entra al panel", async () => {
      const { order } = await buy();
      await expire(order);
      await notify(order, 7, "approved");
      const other = await loginAs();
      await other.agent.get(`/orders/${order._id}`).expect(404);
      await other.agent.get("/admin/ventas").expect(403);
      await request.get("/admin/ventas").expect(302);
    });

    it("una compra anterior, sin el campo, se sigue viendo", async () => {
      const { agent, order } = await buy();
      await Order.collection.updateOne({ code: order.code }, { $unset: { unusedPayments: "" } });
      await agent.get(`/orders/${order._id}`).expect(200);
      await notify(order, 1, "approved");
      await notify(order, 2, "approved");
      expect((await stored(order)).unusedPayments).to.have.length(1);
    });
  });
});
