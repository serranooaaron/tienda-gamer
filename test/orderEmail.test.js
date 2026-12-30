import { expect } from "chai";
import Order from "../src/models/order.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { cancelOrder, handleNotification } from "../src/services/payments.service.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs } from "./helpers.js";

// Ni Mercado Pago ni Brevo: se reemplazan las funciones del cliente y se guarda lo enviado.
const original = { ...mercadoPago };
const originalSend = mailer.send;
let payments;
let sent;
const settle = () => new Promise((resolve) => setTimeout(resolve, 80));

const buy = async (agent, cartId, overrides = {}) => {
  const product = await createProduct({ price: 1500, stock: 3, ...overrides });
  await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
  const { body } = await agent.post("/api/orders").send(PICKUP).expect(201);
  return body.payload;
};
const pay = (order, overrides = {}) => {
  const payment = {
    id: 987654321,
    status: "approved",
    status_detail: "accredited",
    payment_method_id: "visa",
    external_reference: order._id,
    transaction_amount: order.total,
    ...overrides,
  };
  payments.set(String(payment.id), payment);
  return payment;
};
const comeBack = (agent, order, paymentId = 987654321) => agent.get(`/orders/${order._id}/pago?payment_id=${paymentId}`).expect(303);

describe("Email de compra confirmada", () => {
  beforeEach(() => {
    process.env.MP_ACCESS_TOKEN = "token-de-tests";
    process.env.APP_URL = "https://tienda.example";
    payments = new Map();
    sent = [];
    mercadoPago.getPayment = async (id) => {
      if (!payments.has(String(id))) throw Object.assign(new Error("no existe"), { status: 404 });
      return payments.get(String(id));
    };
    mailer.send = async (email) => { sent.push(email); };
  });
  afterEach(() => {
    Object.assign(mercadoPago, original);
    mailer.send = originalSend;
    delete process.env.MP_ACCESS_TOKEN;
    delete process.env.APP_URL;
  });

  it("al aprobarse el pago, el comprador recibe el detalle de la compra guardada", async () => {
    const { agent, cartId, email } = await loginAs();
    const order = await buy(agent, cartId, { title: "Mouse M601RGB" });
    pay(order);
    await comeBack(agent, order);
    await settle();

    expect(sent).to.have.length(1);
    const [mail] = sent;
    expect(mail.to).to.equal(email);
    expect(mail.subject).to.equal(`Compra ${order.code} confirmada · Tienda Gamer`);
    // Intl separa el signo del monto con un espacio de no separación, como en la página.
    expect(mail.text).to.include("2 × Mouse M601RGB").and.match(/Mouse M601RGB: \$\s3\.000/).and.match(/Total: \$\s3\.000/);
    expect(mail.text).to.include("Pagaste con Visa · N.º de operación: 987654321");
    expect(mail.text).to.include(`https://tienda.example/orders/${order._id}`);
  });

  it("sale una sola vez aunque lleguen la vuelta, el webhook y avisos repetidos", async () => {
    const { agent, cartId } = await loginAs();
    const order = await buy(agent, cartId);
    pay(order);
    await Promise.all([
      handleNotification({ type: "payment", paymentId: "987654321" }),
      handleNotification({ type: "payment", paymentId: "987654321" }),
    ]);
    await comeBack(agent, order);
    await handleNotification({ type: "payment", paymentId: "987654321" });
    await settle();
    expect(sent).to.have.length(1);
  });

  it("un pago rechazado o en proceso no envía nada, y la aprobación posterior sí", async () => {
    const { agent, cartId } = await loginAs();
    const order = await buy(agent, cartId);
    pay(order, { id: 111, status: "rejected", status_detail: "cc_rejected_other_reason" });
    await comeBack(agent, order, 111);
    pay(order, { id: 222, status: "in_process" });
    await handleNotification({ type: "payment", paymentId: "222" });
    await settle();
    expect(sent).to.have.length(0);

    pay(order, { id: 333 });
    await handleNotification({ type: "payment", paymentId: "333" });
    await settle();
    expect(sent).to.have.length(1);
    expect(sent[0].text).to.include("N.º de operación: 333");
  });

  it("una compra vencida que se paga tarde no se revive ni se confirma: el pago queda para reintegrar", async () => {
    const { agent, cartId } = await loginAs();
    const order = await buy(agent, cartId);
    await cancelOrder(order._id);
    pay(order);
    await handleNotification({ type: "payment", paymentId: "987654321" });
    await settle();
    const saved = await Order.findById(order._id).lean();
    expect(saved.status).to.equal("cancelada");
    expect(saved.unusedPayments.map(({ id, status }) => ({ id, status }))).to.deep.equal([{ id: "987654321", status: "por-reintegrar" }]);
    // Sale el aviso del reintegro (test/unusedPayments.test.js), nunca la confirmación de la compra.
    expect(sent.filter((mail) => mail.subject.includes("confirmada"))).to.have.length(0);
  });

  it("si el email falla, la compra queda pagada igual", async () => {
    mailer.send = async () => { throw new Error("Brevo caído"); };
    const errors = [];
    const originalError = console.error;
    console.error = (message) => errors.push(message);
    try {
      const { agent, cartId } = await loginAs();
      const order = await buy(agent, cartId);
      pay(order);
      await comeBack(agent, order);
      await settle();
      expect((await Order.findById(order._id).lean()).status).to.equal("pagada");
    } finally {
      console.error = originalError;
    }
    expect(errors.join(" ")).to.include("Brevo caído");
  });

  it("el nombre del producto va escapado en el email", async () => {
    const { agent, cartId } = await loginAs();
    const order = await buy(agent, cartId, { title: "Teclado <script>alert(1)</script>" });
    pay(order);
    await comeBack(agent, order);
    await settle();
    expect(sent[0].html).to.include("Teclado &lt;script&gt;alert(1)&lt;/script&gt;").and.not.include("<script>");
  });
});
