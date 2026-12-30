// Arrepentimiento de una compra pagada: aviso a la tienda, lista de pendientes, devolución
// registrada (transferencia) o avisada por Mercado Pago, stock y ventas.
import { expect } from "chai";
import AuditLog from "../src/models/auditLog.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import Setting from "../src/models/setting.model.js";
import User from "../src/models/user.model.js";
import { clearBankCache } from "../src/services/bank.service.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { handleNotification } from "../src/services/payments.service.js";
import { readSalesFilters, salesReport } from "../src/services/sales.service.js";
import { REFUND_LIST_LIMIT, pendingWithdrawals } from "../src/services/withdrawal.service.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

// Cuenta de ejemplo con dígitos verificadores válidos (no es de la tienda).
const ACCOUNT = { holder: "Tienda Gamer SRL", bankName: "Banco de Prueba", cbu: "2850590940090418135201", alias: "tienda.gamer.demo", cuit: "30500010912" };
const originalSend = mailer.send;
const originalGetPayment = mercadoPago.getPayment;
const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\u00a0/g, " ").replace(/\s+/g, " ");

describe("Devolución de una compra con arrepentimiento", () => {
  let mails;
  let payments;
  let staff;

  beforeEach(async () => {
    mails = [];
    payments = new Map();
    mailer.send = async (mail) => { mails.push(mail); };
    mercadoPago.getPayment = async (id) => payments.get(String(id));
    // Cuentas de otros tests: acá solo reciben avisos las que crea cada uno.
    await User.updateMany({}, { $set: { role: "user" } });
    await Order.deleteMany({});
    await Setting.deleteMany({ key: "banco" });
    await Setting.create({ key: "banco", bank: { enabled: true, ...ACCOUNT } });
    clearBankCache();
    staff = await loginAs("ventas");
  });
  afterEach(async () => {
    mailer.send = originalSend;
    mercadoPago.getPayment = originalGetPayment;
    await Setting.deleteMany({ key: "banco" });
    clearBankCache();
  });

  const stored = (order) => Order.findById(order._id).lean();
  const stockOf = async (product) => (await Product.findById(product._id).lean()).stock;
  const mailsTo = (email) => mails.filter((mail) => mail.to === email);
  // Los emails salen después de responder: se espera hasta que aparezcan.
  const waitFor = async (check) => {
    for (let i = 0; i < 150 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    return check();
  };

  const buy = async (paymentMethod) => {
    const buyer = await loginAs();
    const product = await createProduct({ price: 2500, stock: 5 });
    await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
    const { body } = await buyer.agent.post("/api/orders").send({ ...PICKUP, ...(paymentMethod ? { paymentMethod } : {}) }).expect(201);
    return { buyer, product, order: body.payload };
  };
  const sendReceipt = (buyer, order) => buyer.agent.post(`/api/orders/${order._id}/transfer`).field("operationNumber", "OP-123456").expect(201);
  const paidByTransfer = async () => {
    const sale = await buy("transferencia");
    await sendReceipt(sale.buyer, sale.order);
    const { transfer } = await stored(sale.order);
    await staff.agent.post(`/api/orders/${sale.order._id}/transfer/confirm`).send({ submittedAt: transfer.submittedAt.toISOString() }).expect(200);
    return sale;
  };
  const notify = (order, id, status) => {
    payments.set(String(id), { id, status, status_detail: "x", payment_method_id: "visa", external_reference: String(order._id), transaction_amount: order.total });
    return handleNotification({ type: "payment", paymentId: String(id) });
  };
  const paidByCard = async () => {
    const sale = await buy();
    await notify(sale.order, 900, "approved");
    return sale;
  };
  const withdraw = async ({ buyer, order }, reason) => (await buyer.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({ reason }).expect(201)).body.payload;
  const refund = (who, order, body) => who.agent.post(`/api/orders/${order._id}/arrepentimiento/devolucion`).send(body);

  describe("aviso a la tienda", () => {
    it("una compra pagada avisa a ventas y al administrador con los datos para devolver", async () => {
      const admin = await loginAs("admin");
      const sale = await paidByTransfer();
      const { code } = await withdraw(sale, "No era compatible");
      await waitFor(() => mails.filter((mail) => mail.subject.includes("Hay que devolver")).length >= 2);

      const notices = mails.filter((mail) => mail.subject.includes("Hay que devolver"));
      expect(notices.map((mail) => mail.to)).to.have.members([staff.email, admin.email]);
      expect(notices[0].subject).to.include(sale.order.code);
      expect(notices[0].text.replace(/\u00a0/g, " ")).to.include(code).and.include("$ 5.000").and.include("No era compatible").and.include("Transferencia");
      expect(mailsTo(sale.buyer.email).some((mail) => mail.subject.includes(code))).to.equal(true);
    });

    it("con el comprobante sin confirmar también avisa; sin nada pagado, no", async () => {
      const sent = await buy("transferencia");
      await sendReceipt(sent.buyer, sent.order);
      mails.length = 0;
      await withdraw(sent);
      expect(await waitFor(() => mails.find((mail) => mail.to === staff.email && mail.subject.includes("Hay que revisar")))).to.not.equal(undefined);

      mails.length = 0;
      const unpaid = await buy();
      await withdraw(unpaid);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(mails.map((mail) => mail.to)).to.deep.equal([unpaid.buyer.email]);
    });

    it("el motivo que escribe el comprador sale escapado en el email", async () => {
      const sale = await paidByCard();
      await withdraw(sale, "<img src=x onerror=alert(1)>");
      const notice = await waitFor(() => mails.find((mail) => mail.to === staff.email && mail.subject.includes("Hay que devolver")));
      expect(notice.html).to.include("&lt;img src=x").and.not.include("<img src=x");
    });

    it("si el email a la tienda falla, el pedido queda registrado y en la lista", async () => {
      const sale = await paidByCard();
      mailer.send = async () => { throw new Error("Brevo caído"); };
      await withdraw(sale);
      expect((await pendingWithdrawals()).map((item) => item.code)).to.deep.equal([sale.order.code]);
    });
  });

  describe("registrar la devolución de una transferencia", () => {
    it("cancela la compra, repone el stock, avisa al comprador y queda en el registro", async () => {
      const sale = await paidByTransfer();
      await withdraw(sale);
      expect(await stockOf(sale.product)).to.equal(3);
      mails.length = 0;

      const { body } = await refund(staff, sale.order, { credited: true, operationNumber: " DEV 7788 " }).expect(200);
      expect(body.message).to.include(sale.order.code);
      const after = await stored(sale.order);
      expect(after).to.include({ status: "cancelada", cancelReason: "arrepentimiento" });
      expect(after.withdrawal.refund).to.include({ credited: true, amount: 5000, reference: "DEV7788", byEmail: staff.email });
      expect(after.withdrawal.refund.at).to.be.instanceOf(Date);
      expect(await stockOf(sale.product)).to.equal(5);

      const mail = await waitFor(() => mailsTo(sale.buyer.email)[0]);
      expect(mail.subject).to.include("Devolvimos").and.include(sale.order.code);
      expect(mail.text.replace(/\u00a0/g, " ")).to.include("$ 5.000").and.include("DEV7788");
      const [entry] = await AuditLog.find({ "target.id": after._id, action: "pago.devuelto" }).lean();
      expect(entry).to.include({ actorEmail: staff.email });

      const page = plain((await sale.buyer.agent.get(`/orders/${sale.order._id}`).expect(200)).text);
      expect(page).to.include("Te devolvimos $ 5.000").and.include("DEV7788").and.not.include(staff.email);
      expect(await pendingWithdrawals()).to.deep.equal([]);
    });

    it("dos registros a la vez reponen el stock y avisan una sola vez", async () => {
      const sale = await paidByTransfer();
      await withdraw(sale);
      mails.length = 0;
      const results = await Promise.all([1, 2, 3].map((n) => refund(staff, sale.order, { credited: true, operationNumber: `DEV-000${n}` })));
      expect(results.map((res) => res.status).sort()).to.deep.equal([200, 409, 409]);
      expect(await stockOf(sale.product)).to.equal(5);
      await waitFor(() => mailsTo(sale.buyer.email).length);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(mailsTo(sale.buyer.email)).to.have.length(1);
    });

    it("con el comprobante sin confirmar se registra la devolución o que nunca se acreditó, sin sumar stock otra vez", async () => {
      for (const credited of [true, false]) {
        const sale = await buy("transferencia");
        await sendReceipt(sale.buyer, sale.order);
        await withdraw(sale);
        expect(await stockOf(sale.product)).to.equal(5);
        expect((await pendingWithdrawals()).map((item) => item.code)).to.deep.equal([sale.order.code]);
        mails.length = 0;
        await refund(staff, sale.order, credited ? { credited, operationNumber: "DEV-1234" } : { credited }).expect(200);
        const { withdrawal } = await stored(sale.order);
        expect(withdrawal.refund).to.include({ credited, amount: credited ? 5000 : 0, reference: credited ? "DEV-1234" : null });
        expect(await stockOf(sale.product)).to.equal(5);
        expect(await pendingWithdrawals()).to.deep.equal([]);
        const mail = await waitFor(() => mailsTo(sale.buyer.email)[0]);
        expect(mail.subject).to.include(credited ? "Devolvimos" : "no se acreditó");
      }
    });

    it("solo ventas o el administrador, y solo sobre un arrepentimiento pendiente de una transferencia", async () => {
      const sale = await paidByTransfer();
      const body = { credited: true, operationNumber: "DEV-1234" };
      // Todavía no hay arrepentimiento.
      await refund(staff, sale.order, body).expect(409);
      await withdraw(sale);
      await request.post(`/api/orders/${sale.order._id}/arrepentimiento/devolucion`).send(body).expect(401);
      await refund(sale.buyer, sale.order, body).expect(403);
      await staff.agent.post("/api/orders/no-es-un-id/arrepentimiento/devolucion").send(body).expect(404);
      await staff.agent.post("/api/orders/000000000000000000000000/arrepentimiento/devolucion").send(body).expect(404);
      // Un pago confirmado no puede cerrarse como "no se acreditó".
      await refund(staff, sale.order, { credited: false }).expect(409);
      expect((await stored(sale.order)).status).to.equal("pagada");

      const card = await paidByCard();
      await withdraw(card);
      const res = await refund(staff, card.order, body).expect(409);
      expect(res.body.message).to.include("Mercado Pago");
      expect((await stored(card.order)).status).to.equal("pagada");
    });

    it("rechaza datos inválidos sin cambiar nada", async () => {
      const sale = await paidByTransfer();
      await withdraw(sale);
      for (const operationNumber of [undefined, "", "abc", "x".repeat(31), "<b>1234</b>", { $ne: null }, ["DEV-1234"], 123456]) {
        const res = await refund(staff, sale.order, { credited: true, operationNumber }).expect(400);
        expect(res.body.field, JSON.stringify(operationNumber)).to.equal("operationNumber");
      }
      for (const credited of [undefined, "false", null, { $ne: true }]) await refund(staff, sale.order, { credited, operationNumber: "DEV-1234" }).expect(400);
      expect((await stored(sale.order)).status).to.equal("pagada");
      expect(await stockOf(sale.product)).to.equal(3);
    });
  });

  describe("pago con Mercado Pago", () => {
    it("cuando Mercado Pago avisa el reintegro, la compra se cierra sola una vez y el comprador recibe el aviso", async () => {
      const sale = await paidByCard();
      await withdraw(sale);
      expect((await pendingWithdrawals()).map((item) => item.code)).to.deep.equal([sale.order.code]);
      mails.length = 0;

      await Promise.all([notify(sale.order, 900, "refunded"), notify(sale.order, 900, "refunded")]);
      const after = await stored(sale.order);
      expect(after.status).to.equal("cancelada");
      expect(after.withdrawal.refund).to.include({ credited: true, amount: 5000, reference: "900", byEmail: null });
      expect(await stockOf(sale.product)).to.equal(5);
      expect(await pendingWithdrawals()).to.deep.equal([]);
      await waitFor(() => mailsTo(sale.buyer.email).length);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(mailsTo(sale.buyer.email)).to.have.length(1);
      expect(mailsTo(sale.buyer.email)[0].subject).to.include("Devolvimos");
    });

    it("un reintegro sin arrepentimiento cancela la compra como antes, sin ese email", async () => {
      const sale = await paidByCard();
      await waitFor(() => mailsTo(sale.buyer.email).length);
      mails.length = 0;
      await notify(sale.order, 900, "refunded");
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(mails).to.deep.equal([]);
      expect((await stored(sale.order)).withdrawal?.refund ?? null).to.equal(null);
    });
  });

  describe("panel", () => {
    it("las ventas no cuentan lo que hay que devolver, y lo dicen aparte", async () => {
      const kept = await paidByTransfer();
      const sale = await paidByTransfer();
      const before = (await salesReport(readSalesFilters({}))).summary;
      expect(before).to.include({ paid: 2, revenue: 10000, units: 4, withdrawn: 0, withdrawnTotal: 0 });

      await withdraw(sale);
      const { summary } = await salesReport(readSalesFilters({}));
      expect(summary).to.include({ paid: 1, revenue: 5000, units: 2, averageTicket: 5000, withdrawn: 1, withdrawnTotal: 5000 });
      expect(summary.topProducts.map((item) => item.title)).to.deep.equal([kept.product.title]);

      const codes = async (estado) => (await salesReport(readSalesFilters({ estado }))).orders.map((order) => order.code);
      expect(await codes("pagada")).to.deep.equal([kept.order.code]);
      expect(await codes("arrepentimiento")).to.deep.equal([sale.order.code]);

      await refund(staff, sale.order, { credited: true, operationNumber: "DEV-1234" }).expect(200);
      const after = (await salesReport(readSalesFilters({}))).summary;
      expect(after).to.include({ paid: 1, revenue: 5000, withdrawn: 0, withdrawnTotal: 0, cancelled: 1 });
      expect(await codes("arrepentimiento")).to.deep.equal([sale.order.code]);
    });

    it("Ventas lista los arrepentimientos por resolver y el detalle muestra qué hacer según el pago", async () => {
      const transfer = await paidByTransfer();
      const card = await paidByCard();
      await withdraw(transfer, "<script>x</script>");
      await withdraw(card);

      const sales = await staff.agent.get("/admin/ventas").expect(200);
      expect(sales.text).to.include("Arrepentimientos por resolver").and.include(transfer.order.code).and.include(card.order.code);

      const byTransfer = (await staff.agent.get(`/orders/${transfer.order._id}`).expect(200)).text;
      expect(byTransfer).to.include(`data-refund="${transfer.order._id}"`).and.include("&lt;script&gt;x").and.not.include("<script>x</script>");
      expect(byTransfer).to.include("El comprador pidió el arrepentimiento").and.not.include("Pediste el arrepentimiento");
      const byCard = plain((await staff.agent.get(`/orders/${card.order._id}`).expect(200)).text);
      expect(byCard).to.include("Devolvé el pago N.º 900 desde la cuenta de Mercado Pago");
      const own = (await transfer.buyer.agent.get(`/orders/${transfer.order._id}`).expect(200)).text;
      expect(own).to.include("Pediste el arrepentimiento").and.not.include("data-refund=");
    });

    it("si ya se había despachado, los avisos y el detalle piden esperar los productos", async () => {
      const sale = await paidByTransfer();
      await Order.updateOne({ _id: sale.order._id }, { $set: { "shipping.status": "despachado" } });
      await withdraw(sale);
      const notice = await waitFor(() => mails.find((mail) => mail.to === staff.email && mail.subject.includes("Hay que devolver")));
      expect(notice.text).to.include("ya se había despachado");
      expect(mailsTo(sale.buyer.email).at(-1).text).to.include("los pasos para devolver el producto");
      const page = (await staff.agent.get(`/orders/${sale.order._id}`).expect(200)).text;
      expect(page).to.include("cuando los productos estén de vuelta");
      expect((await staff.agent.get("/admin/ventas").expect(200)).text).to.include("Ya despachada");
    });

    it("encuentra las compras que ya tenían el arrepentimiento pedido antes de este cambio, las más viejas primero", async () => {
      const [first, second] = [await paidByTransfer(), await paidByCard()];
      const at = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
      // Como quedaban guardadas: sin el campo de la devolución.
      await Order.collection.updateOne({ code: second.order.code }, { $set: { withdrawal: { code: "ARR-00000002", requestedAt: at(5), reason: null } } });
      await Order.collection.updateOne({ code: first.order.code }, { $set: { withdrawal: { code: "ARR-00000001", requestedAt: at(2), reason: null } } });
      expect((await pendingWithdrawals()).map((item) => item.code)).to.deep.equal([second.order.code, first.order.code]);
      await refund(staff, first.order, { credited: true, operationNumber: "DEV-1234" }).expect(200);
      expect((await pendingWithdrawals()).map((item) => item.code)).to.deep.equal([second.order.code]);
      expect(REFUND_LIST_LIMIT).to.equal(50);
    });
  });
});
