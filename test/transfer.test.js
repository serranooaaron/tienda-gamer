import { expect } from "chai";
import AuditLog from "../src/models/auditLog.model.js";
import BankChange from "../src/models/bankChange.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import Receipt from "../src/models/receipt.model.js";
import Setting from "../src/models/setting.model.js";
import { clearBankCache, getBankSettings } from "../src/services/bank.service.js";
import { expireStaleOrders } from "../src/services/payments.service.js";
import { isValidCbu, isValidCuit } from "../src/utils/bankAccount.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs, randomPassword, request } from "./helpers.js";

// Cuentas de ejemplo con dígitos verificadores válidos (no son de la tienda).
const ACCOUNT = { holder: "Tienda Gamer SRL", bankName: "Banco de Prueba", cbu: "2850590940090418135201", alias: "tienda.gamer.demo", cuit: "30-50001091-2" };
const OTHER_CBU = "0170099220000067797370";

const settle = () => new Promise((resolve) => setTimeout(resolve, 80));
// Un PNG mínimo: la firma de 8 bytes más algo de contenido.
const png = (extra = "a") => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`comprobante-${extra}`)]);
const pdf = () => Buffer.from("%PDF-1.4\n% comprobante de prueba\n");

const enableTransfer = async (overrides = {}) => {
  await Setting.create({ key: "banco", bank: { enabled: true, ...ACCOUNT, cuit: "30500010912", ...overrides } });
  clearBankCache();
};

const buyWithTransfer = async ({ price = 20000, stock = 5 } = {}) => {
  const buyer = await loginAs();
  const product = await createProduct({ price, stock });
  await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
  const { body } = await buyer.agent.post("/api/orders").send({ ...PICKUP, paymentMethod: "transferencia" }).expect(201);
  return { buyer, product, order: body.payload };
};

const submit = (agent, orderId, { files = [png()], operation = "OP-123456" } = {}) => {
  let req = agent.post(`/api/orders/${orderId}/transfer`);
  files.forEach((file, i) => {
    const isPdf = file.toString("ascii", 0, 5) === "%PDF-";
    req = req.attach("receipts", file, { filename: `comprobante-${i}.${isPdf ? "pdf" : "png"}`, contentType: isPdf ? "application/pdf" : "image/png" });
  });
  if (operation) req = req.field("operationNumber", operation);
  return req;
};

describe("Pago por transferencia", () => {
  let sent;
  const originalSend = mailer.send;
  beforeEach(() => {
    sent = [];
    mailer.send = async (email) => { sent.push(email); };
    process.env.APP_URL = "https://tienda.example";
  });
  afterEach(() => {
    mailer.send = originalSend;
    delete process.env.APP_URL;
  });

  describe("validación de los datos de la cuenta", () => {
    it("reconoce CBU, CVU y CUIT con sus dígitos verificadores", () => {
      expect(isValidCbu(ACCOUNT.cbu)).to.equal(true);
      expect(isValidCbu(OTHER_CBU)).to.equal(true);
      expect(isValidCbu("2850590940090418135202")).to.equal(false);
      expect(isValidCbu("285059094009041813520")).to.equal(false);
      expect(isValidCuit("30-50001091-2")).to.equal(true);
      expect(isValidCuit("30-50001091-3")).to.equal(false);
      expect(isValidCuit("99500010912")).to.equal(false);
    });
  });

  describe("datos bancarios desde el panel", () => {
    it("el cambio se aplica recién con el link del email y avisa a todos los administradores", async () => {
      const admin = await loginAs("admin");
      await loginAs("admin");
      const res = await admin.agent.post("/api/settings/bank/change").send({ account: ACCOUNT, password: admin.password }).expect(202);
      expect(res.body.message).to.include(admin.email);
      // Todavía no cambió nada.
      expect((await getBankSettings()).configured).to.equal(false);

      const [mail] = sent;
      expect(mail.to).to.equal(admin.email);
      expect(mail.text).to.include(ACCOUNT.cbu).and.include("30-50001091-2");
      const token = mail.text.match(/confirmar\?token=([\w-]{43})/)[1];

      // Abrir el link no cambia nada: muestra los datos y un botón.
      const page = await admin.agent.get(`/admin/datos-bancarios/confirmar?token=${token}`).expect(200);
      expect(page.text).to.include(ACCOUNT.cbu).and.include("data-bank-confirm");
      expect((await getBankSettings()).configured).to.equal(false);

      await admin.agent.post("/api/settings/bank/confirm").send({ token }).expect(200);
      const bank = await getBankSettings();
      expect(bank.account).to.include({ cbu: ACCOUNT.cbu, cuit: "30500010912", alias: "tienda.gamer.demo" });
      // Cargar los datos no enciende la transferencia: eso es aparte.
      expect(bank.enabled).to.equal(false);

      await settle();
      const notices = sent.filter((email) => email.subject.startsWith("Aviso: cambiaron los datos bancarios"));
      expect(notices).to.have.length(2);
      expect(notices[0].text).to.include("…5201").and.include(admin.email);
      const actions = (await AuditLog.find().sort({ createdAt: 1 }).lean()).map((entry) => entry.action);
      expect(actions).to.deep.equal(["banco.pedido", "banco.cambiado"]);

      // El link sirve una sola vez.
      await admin.agent.post("/api/settings/bank/confirm").send({ token }).expect(400);
    });

    it("con la contraseña incorrecta no pide nada, y a los 5 intentos bloquea", async () => {
      const admin = await loginAs("admin");
      const wrong = randomPassword();
      for (let i = 0; i < 5; i += 1) {
        const res = await admin.agent.post("/api/settings/bank/change").send({ account: ACCOUNT, password: wrong }).expect(401);
        expect(res.body.field).to.equal("password");
      }
      await admin.agent.post("/api/settings/bank/change").send({ account: ACCOUNT, password: admin.password }).expect(429);
      expect(await BankChange.countDocuments()).to.equal(0);
      expect(sent).to.have.length(0);
    });

    it("rechaza CBU o CUIT mal copiados, campos extra y operadores sin guardar nada", async () => {
      const admin = await loginAs("admin");
      const cases = [
        [{ ...ACCOUNT, cbu: "2850590940090418135202" }, "cbu"],
        [{ ...ACCOUNT, cbu: "12345" }, "cbu"],
        [{ ...ACCOUNT, cuit: "30-50001091-3" }, "cuit"],
        [{ ...ACCOUNT, alias: "a b" }, "alias"],
        [{ ...ACCOUNT, holder: "x" }, "holder"],
        [{ ...ACCOUNT, holder: "<script>alert(1)</script>" }, "holder"],
        [{ ...ACCOUNT, cbu: { $ne: null } }, "cbu"],
        [{ ...ACCOUNT, enabled: true }, null],
      ];
      for (const [account, field] of cases) {
        const res = await admin.agent.post("/api/settings/bank/change").send({ account, password: admin.password });
        expect(res.status, JSON.stringify(account).slice(0, 60)).to.equal(400);
        if (field) expect(res.body.field).to.equal(field);
      }
      expect(await BankChange.countDocuments()).to.equal(0);
    });

    it("ventas y compradores no ven ni cambian los datos bancarios", async () => {
      for (const role of ["ventas", "user"]) {
        const { agent, password } = await loginAs(role);
        await agent.get("/api/settings/bank").expect(403);
        await agent.post("/api/settings/bank/change").send({ account: ACCOUNT, password }).expect(403);
        await agent.put("/api/settings/bank/enabled").send({ enabled: true }).expect(403);
        await agent.post("/api/settings/bank/confirm").send({ token: "x".repeat(43) }).expect(403);
      }
      await request.post("/api/settings/bank/change").send({ account: ACCOUNT }).expect(401);
    });

    it("el link solo sirve para quien lo pidió, vence, y dos confirmaciones a la vez aplican una", async () => {
      const first = await loginAs("admin");
      const second = await loginAs("admin");
      await first.agent.post("/api/settings/bank/change").send({ account: ACCOUNT, password: first.password }).expect(202);
      const token = sent[0].text.match(/confirmar\?token=([\w-]{43})/)[1];

      await second.agent.post("/api/settings/bank/confirm").send({ token }).expect(400);
      expect((await second.agent.get(`/admin/datos-bancarios/confirmar?token=${token}`)).text).to.include("El link venció o ya se usó");

      const results = await Promise.all([1, 2, 3].map(() => first.agent.post("/api/settings/bank/confirm").send({ token })));
      expect(results.filter((res) => res.status === 200)).to.have.length(1);
      expect(await AuditLog.countDocuments({ action: "banco.cambiado" })).to.equal(1);

      // Un pedido vencido ya no confirma.
      await first.agent.post("/api/settings/bank/change").send({ account: { ...ACCOUNT, cbu: OTHER_CBU }, password: first.password }).expect(202);
      const late = sent.at(-1).text.match(/confirmar\?token=([\w-]{43})/)[1];
      await BankChange.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      await first.agent.post("/api/settings/bank/confirm").send({ token: late }).expect(400);
      expect((await getBankSettings()).account.cbu).to.equal(ACCOUNT.cbu);
    });

    it("no deja activar la transferencia sin cuenta, y activar o apagar queda registrado", async () => {
      const admin = await loginAs("admin");
      await admin.agent.put("/api/settings/bank/enabled").send({ enabled: true }).expect(409);
      await enableTransfer({ enabled: false });
      await admin.agent.put("/api/settings/bank/enabled").send({ enabled: "sí" }).expect(400);
      await admin.agent.put("/api/settings/bank/enabled").send({ enabled: true }).expect(200);
      expect((await getBankSettings()).enabled).to.equal(true);
      await admin.agent.put("/api/settings/bank/enabled").send({ enabled: false }).expect(200);
      expect(await AuditLog.countDocuments({ action: "banco.activado" })).to.equal(2);
    });
  });

  describe("checkout con transferencia", () => {
    it("sin la transferencia activa no se puede elegir", async () => {
      const buyer = await loginAs();
      const product = await createProduct({ stock: 3 });
      await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      const page = await buyer.agent.get("/checkout").expect(200);
      expect(page.text).to.not.include('value="transferencia"');
      const res = await buyer.agent.post("/api/orders").send({ ...PICKUP, paymentMethod: "transferencia" }).expect(400);
      expect(res.body.field).to.equal("paymentMethod");
      // El carrito sigue intacto y el stock no se tocó.
      expect((await Product.findById(product._id).lean()).stock).to.equal(3);
    });

    it("la compra guarda la cuenta que vio el comprador, reserva 48 horas y manda los datos por email", async () => {
      await enableTransfer();
      const { buyer, product, order } = await buyWithTransfer({ stock: 4 });
      const saved = await Order.findById(order._id).lean();
      expect(saved.payment.provider).to.equal("transferencia");
      expect(saved.transfer.bank).to.include({ cbu: ACCOUNT.cbu, holder: ACCOUNT.holder });
      const hours = (new Date(saved.transfer.deadline) - new Date(saved.createdAt)) / 3600000;
      expect(Math.round(hours)).to.equal(48);
      expect((await Product.findById(product._id).lean()).stock).to.equal(3);

      await settle();
      const mail = sent.find((email) => email.subject.startsWith("Datos para transferir"));
      expect(mail.to).to.equal(buyer.email);
      expect(mail.text).to.include(ACCOUNT.cbu).and.include("Mandar el comprobante");

      // Si después cambia la cuenta, la compra conserva la que vio.
      await Setting.updateOne({ key: "banco" }, { $set: { "bank.cbu": OTHER_CBU } });
      clearBankCache();
      const page = await buyer.agent.get(`/orders/${order._id}`).expect(200);
      expect(page.text).to.include(ACCOUNT.cbu).and.not.include(OTHER_CBU);

      // No se puede pagar con Mercado Pago una compra por transferencia.
      await buyer.agent.post(`/api/orders/${order._id}/pay`).expect(409);
    });

    it("rechaza formas de pago desconocidas u operadores", async () => {
      await enableTransfer();
      const buyer = await loginAs();
      const product = await createProduct();
      await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      for (const paymentMethod of ["efectivo", { $ne: null }, ["transferencia"]]) {
        await buyer.agent.post("/api/orders").send({ ...PICKUP, paymentMethod }).expect(400);
      }
      expect(await Order.countDocuments()).to.equal(0);
    });

    it("el checkout ofrece la transferencia solo cuando está activa", async () => {
      await enableTransfer();
      const buyer = await loginAs();
      const product = await createProduct();
      await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      const page = await buyer.agent.get("/checkout").expect(200);
      expect(page.text).to.include('value="transferencia"').and.include("Transferencia bancaria");
    });
  });

  describe("comprobante del comprador", () => {
    it("el comprobante y el número de operación pasan la compra a esperando confirmación y avisan a la tienda", async () => {
      await enableTransfer();
      const ventas = await loginAs("ventas");
      const admin = await loginAs("admin");
      const { buyer, order } = await buyWithTransfer();
      sent = [];

      await submit(buyer.agent, order._id).expect(201);
      const saved = await Order.findById(order._id).lean();
      expect(saved.status).to.equal("por-confirmar");
      expect(saved.transfer.operationNumber).to.equal("OP-123456");
      expect(saved.transfer.receipts).to.have.length(1);
      const receipt = await Receipt.findById(saved.transfer.receipts[0].receipt).lean();
      expect(receipt).to.include({ contentType: "image/png", deleteAfter: null });

      await settle();
      expect(sent.map((email) => email.to)).to.include.members([buyer.email, ventas.email, admin.email]);
      expect(sent.find((email) => email.to === ventas.email).subject).to.include(saved.code);

      // Ya no vence: la tienda tiene que revisarlo.
      await Order.updateOne({ _id: order._id }, { $set: { "transfer.deadline": new Date(Date.now() - 1000) } });
      await expireStaleOrders();
      expect((await Order.findById(order._id).lean()).status).to.equal("por-confirmar");
    });

    it("alcanza con uno de los dos: solo el número o solo un PDF", async () => {
      await enableTransfer();
      const onlyNumber = await buyWithTransfer();
      await submit(onlyNumber.buyer.agent, onlyNumber.order._id, { files: [] }).expect(201);
      const onlyPdf = await buyWithTransfer();
      await submit(onlyPdf.buyer.agent, onlyPdf.order._id, { files: [pdf()], operation: null }).expect(201);
      expect((await Order.findById(onlyPdf.order._id).lean()).transfer.receipts[0].contentType).to.equal("application/pdf");
    });

    it("rechaza envíos vacíos, archivos falsos, grandes o de más, y números inválidos, sin guardar nada", async () => {
      await enableTransfer();
      const { buyer, order } = await buyWithTransfer();
      const url = `/api/orders/${order._id}/transfer`;

      await submit(buyer.agent, order._id, { files: [], operation: null }).expect(400);
      await buyer.agent.post(url).attach("receipts", Buffer.from("no soy una imagen"), { filename: "x.png", contentType: "image/png" }).expect(400);
      await buyer.agent.post(url).attach("receipts", Buffer.from("<svg/>"), { filename: "x.svg", contentType: "image/svg+xml" }).expect(400);
      const big = Buffer.concat([png(), Buffer.alloc(2 * 1024 * 1024)]);
      const tooBig = await buyer.agent.post(url).attach("receipts", big, { filename: "x.png", contentType: "image/png" }).expect(400);
      expect(tooBig.body.message).to.include("2 MB");
      await submit(buyer.agent, order._id, { files: [png("1"), png("2"), png("3"), png("4")] }).expect(400);
      for (const operation of ["12", "x".repeat(31), "<script>", "OP 12$"]) {
        await submit(buyer.agent, order._id, { files: [], operation }).expect(400);
      }
      await buyer.agent.post(url).send({ operationNumber: { $ne: null } }).expect(400);

      expect(await Receipt.countDocuments()).to.equal(0);
      expect((await Order.findById(order._id).lean()).status).to.equal("pendiente");
    });

    it("no deja mandar comprobantes de compras ajenas, de Mercado Pago ni ya enviadas", async () => {
      await enableTransfer();
      const { buyer, order } = await buyWithTransfer();
      const stranger = await loginAs();
      await submit(stranger.agent, order._id).expect(404);
      await submit(buyer.agent, "no-es-un-id").expect(404);

      const mp = await loginAs();
      const product = await createProduct();
      await mp.agent.post(`/api/carts/${mp.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      const { body } = await mp.agent.post("/api/orders").send(PICKUP).expect(201);
      await submit(mp.agent, body.payload._id).expect(409);

      await submit(buyer.agent, order._id).expect(201);
      const again = await submit(buyer.agent, order._id).expect(409);
      expect(again.body.message).to.include("revisando");
      expect(await Receipt.countDocuments()).to.equal(1);
    });

    it("dos envíos a la vez dejan una sola transición y ningún archivo suelto", async () => {
      await enableTransfer();
      const { buyer, order } = await buyWithTransfer();
      const results = await Promise.all([1, 2, 3].map((i) => submit(buyer.agent, order._id, { files: [png(String(i))] })));
      expect(results.filter((res) => res.status === 201)).to.have.length(1);
      const saved = await Order.findById(order._id).lean();
      expect(saved.transfer.receipts).to.have.length(1);
      expect(await Receipt.countDocuments()).to.equal(1);
    });

    it("avisa si el mismo número de operación o el mismo archivo ya se usó en otra compra", async () => {
      await enableTransfer();
      const first = await buyWithTransfer();
      await submit(first.buyer.agent, first.order._id, { files: [png("igual")], operation: "OP-999999" }).expect(201);
      const second = await buyWithTransfer();
      await submit(second.buyer.agent, second.order._id, { files: [png("otro")], operation: "OP-999999" }).expect(201);
      const third = await buyWithTransfer();
      await submit(third.buyer.agent, third.order._id, { files: [png("igual")], operation: null }).expect(201);

      const code = (await Order.findById(first.order._id).lean()).code;
      expect((await Order.findById(second.order._id).lean()).transfer.duplicates).to.deep.equal([code]);
      expect((await Order.findById(third.order._id).lean()).transfer.duplicates).to.deep.equal([code]);
      const ventas = await loginAs("ventas");
      const page = await ventas.agent.get(`/orders/${second.order._id}`).expect(200);
      expect(page.text).to.include("aparece en").and.include(code);
      // El comprador no ve ese aviso interno.
      expect((await second.buyer.agent.get(`/orders/${second.order._id}`)).text).to.not.include("aparece en");
    });
  });

  describe("revisión del pago", () => {
    it("ventas confirma: la compra queda pagada, pasa a preparar y el comprador recibe la confirmación", async () => {
      await enableTransfer();
      const ventas = await loginAs("ventas");
      const { buyer, order } = await buyWithTransfer();
      await submit(buyer.agent, order._id).expect(201);
      const queue = await ventas.agent.get("/admin/ventas").expect(200);
      expect(queue.text).to.include("Transferencias por confirmar").and.include(order.code);
      sent = [];

      await ventas.agent.post(`/api/orders/${order._id}/transfer/confirm`).expect(200);
      const saved = await Order.findById(order._id).lean();
      expect(saved.status).to.equal("pagada");
      expect(saved.payment).to.include({ status: "approved", method: "transferencia", id: "OP-123456" });
      expect(saved.transfer.reviewedByEmail).to.equal(ventas.email);
      expect(saved.shipping.status).to.equal("preparando");
      const receipt = await Receipt.findOne({ order: order._id }).lean();
      const days = (new Date(receipt.deleteAfter) - Date.now()) / 86400000;
      expect(Math.round(days)).to.equal(90);
      expect(await AuditLog.countDocuments({ action: "pago.confirmado", actorEmail: ventas.email })).to.equal(1);

      await settle();
      const mail = sent.find((email) => email.to === buyer.email);
      expect(mail.subject).to.include("confirmada");
      expect(mail.text).to.include("Confirmamos tu transferencia").and.include("N.º de operación: OP-123456");
      expect((await ventas.agent.get("/admin/envios")).text).to.include(order.code);
    });

    it("una compra por transferencia sin confirmar nunca aparece para despachar", async () => {
      await enableTransfer();
      const ventas = await loginAs("ventas");
      const { buyer, order } = await buyWithTransfer();
      await submit(buyer.agent, order._id).expect(201);
      const page = await ventas.agent.get("/admin/envios").expect(200);
      expect(page.text).to.not.include(order.code);
      await ventas.agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "listo-para-retirar" }).expect(409);
    });

    it("el comprador no confirma su propio pago, y no se confirma lo que no tiene comprobante", async () => {
      await enableTransfer();
      const ventas = await loginAs("ventas");
      const { buyer, order } = await buyWithTransfer();
      await buyer.agent.post(`/api/orders/${order._id}/transfer/confirm`).expect(403);
      await ventas.agent.post(`/api/orders/${order._id}/transfer/confirm`).expect(409);
      await ventas.agent.post("/api/orders/no-es-un-id/transfer/confirm").expect(404);

      await submit(buyer.agent, order._id).expect(201);
      const results = await Promise.all([1, 2].map(() => ventas.agent.post(`/api/orders/${order._id}/transfer/confirm`)));
      expect(results.map((res) => res.status).sort()).to.deep.equal([200, 409]);
      expect(await AuditLog.countDocuments({ action: "pago.confirmado" })).to.equal(1);
    });

    it("rechazar avisa el motivo, da 24 horas más y permite mandar otro comprobante", async () => {
      await enableTransfer();
      const admin = await loginAs("admin");
      const { buyer, order } = await buyWithTransfer();
      await submit(buyer.agent, order._id).expect(201);
      sent = [];

      await admin.agent.post(`/api/orders/${order._id}/transfer/reject`).send({ reason: "no" }).expect(400);
      await admin.agent.post(`/api/orders/${order._id}/transfer/reject`).send({ reason: { $ne: "" } }).expect(400);
      await admin.agent.post(`/api/orders/${order._id}/transfer/reject`).send({ reason: "El monto <b>no</b> coincide con el total" }).expect(200);

      const saved = await Order.findById(order._id).lean();
      expect(saved.status).to.equal("pendiente");
      expect(saved.transfer.rejectReason).to.equal("El monto <b>no</b> coincide con el total");
      const hours = (new Date(saved.transfer.deadline) - Date.now()) / 3600000;
      expect(Math.round(hours)).to.equal(24);
      await settle();
      const mail = sent.find((email) => email.to === buyer.email);
      expect(mail.text).to.include("El monto <b>no</b> coincide");
      expect(mail.html).to.include("El monto &lt;b&gt;no&lt;/b&gt; coincide");
      const page = await buyer.agent.get(`/orders/${order._id}`).expect(200);
      expect(page.text).to.include("Falta un dato").and.include("data-transfer-form");

      await submit(buyer.agent, order._id, { files: [png("nuevo")], operation: "OP-654321" }).expect(201);
      const resent = await Order.findById(order._id).lean();
      expect(resent.status).to.equal("por-confirmar");
      expect(resent.transfer.receipts).to.have.length(2);
      expect(resent.transfer.rejectReason).to.equal(null);
    });
  });

  describe("ver un comprobante", () => {
    it("lo ven quien compró y la tienda, sin caché y aislado; nadie más", async () => {
      await enableTransfer();
      const ventas = await loginAs("ventas");
      const { buyer, order } = await buyWithTransfer();
      await submit(buyer.agent, order._id, { files: [png("ver"), pdf()] }).expect(201);
      const saved = await Order.findById(order._id).lean();
      const [image, document] = saved.transfer.receipts.map((item) => `/orders/${order._id}/comprobantes/${item.receipt}`);

      const own = await buyer.agent.get(image).expect(200);
      expect(own.headers["content-type"]).to.equal("image/png");
      expect(own.headers["cache-control"]).to.equal("private, no-store");
      expect(own.headers["x-content-type-options"]).to.equal("nosniff");
      expect(own.headers["content-security-policy"]).to.include("sandbox").and.include("default-src 'none'");
      expect(own.body.equals(png("ver"))).to.equal(true);
      const file = await ventas.agent.get(document).expect(200);
      expect(file.headers["content-disposition"]).to.match(/^attachment; filename="comprobante-TG-[A-F0-9]+-2\.pdf"$/);

      const stranger = await loginAs();
      await stranger.agent.get(image).expect(404);
      await request.get(image).expect(302);
      await buyer.agent.get(`/orders/${order._id}/comprobantes/64b000000000000000000000`).expect(404);
      await buyer.agent.get(`/orders/${order._id}/comprobantes/no-es-un-id`).expect(404);

      // Pasados los 90 días el archivo se borra: la compra lo explica.
      await Receipt.deleteMany({});
      await buyer.agent.get(image).expect(410);
    });
  });

  describe("vencimiento y arrepentimiento", () => {
    it("sin comprobante, la compra vence a las 48 horas y devuelve el stock; la regla de 2 horas no la toca", async () => {
      await enableTransfer();
      const { order, product } = await buyWithTransfer({ stock: 2 });
      // Creada hace 3 horas: una de Mercado Pago ya habría vencido.
      await Order.collection.updateOne({ _id: Order.castObject({ _id: order._id })._id }, { $set: { createdAt: new Date(Date.now() - 3 * 3600000) } });
      await expireStaleOrders();
      expect((await Order.findById(order._id).lean()).status).to.equal("pendiente");

      await Order.updateOne({ _id: order._id }, { $set: { "transfer.deadline": new Date(Date.now() - 1000) } });
      expect(await expireStaleOrders()).to.equal(1);
      expect((await Order.findById(order._id).lean())).to.include({ status: "cancelada", cancelReason: "vencida" });
      expect((await Product.findById(product._id).lean()).stock).to.equal(2);
    });

    it("el arrepentimiento con el comprobante sin revisar cancela y promete devolver la transferencia", async () => {
      await enableTransfer();
      const { buyer, order, product } = await buyWithTransfer({ stock: 2 });
      await submit(buyer.agent, order._id).expect(201);
      sent = [];
      await buyer.agent.post(`/api/orders/${order._id}/arrepentimiento`).send({}).expect(201);
      const saved = await Order.findById(order._id).lean();
      expect(saved.status).to.equal("cancelada");
      expect((await Product.findById(product._id).lean()).stock).to.equal(2);
      expect(await Receipt.countDocuments({ deleteAfter: null })).to.equal(0);
      const mail = sent.find((email) => email.subject.startsWith("Arrepentimiento"));
      expect(mail.text).to.include("te la devolvemos a la cuenta de origen");
    });
  });

  it("las compras viejas sin forma de pago siguen funcionando con Mercado Pago", async () => {
    const buyer = await loginAs();
    const product = await createProduct();
    await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
    const { body } = await buyer.agent.post("/api/orders").send(PICKUP).expect(201);
    await Order.collection.updateOne({ _id: Order.castObject({ _id: body.payload._id })._id }, { $unset: { "payment.provider": "", transfer: "" } });
    const page = await buyer.agent.get(`/orders/${body.payload._id}`).expect(200);
    expect(page.text).to.include("Pendiente de pago").and.not.include("Pago por transferencia");
  });
});
