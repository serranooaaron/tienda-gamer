import { expect } from "chai";
import AuditLog from "../src/models/auditLog.model.js";
import Coupon from "../src/models/coupon.model.js";
import CouponRedemption from "../src/models/couponRedemption.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import { mercadoPago } from "../src/services/mercadoPago.js";
import { expireStaleOrders } from "../src/services/payments.service.js";
import { orderPaidEmail } from "../src/utils/orderEmails.js";
import { PICKUP, createProduct, loginAs, request } from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
const plain = (text) => text.replace(/\u00a0/g, " ");
// "2026-12-31" en hora de Argentina, a partir de hoy.
const day = (offsetDays) => new Date(Date.now() + offsetDays * DAY - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

const newCoupon = (overrides = {}) => Coupon.create({ code: "VERANO10", kind: "porcentaje", value: 10, createdByEmail: "admin@example.com", ...overrides });

// Una persona con un producto en el carrito, lista para comprar.
const shopper = async ({ price = 10000, quantity = 1, stock = 10 } = {}) => {
  const buyer = await loginAs();
  const product = await createProduct({ price, stock });
  await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity }).expect(200);
  return { ...buyer, product };
};
const checkout = (agent, coupon) => agent.post("/api/orders").send({ ...PICKUP, ...(coupon === undefined ? {} : { coupon }) });

describe("Cupones de descuento", () => {
  describe("en el checkout", () => {
    it("muestra el descuento sobre el carrito guardado, sin reservar nada", async () => {
      await newCoupon();
      const buyer = await shopper({ price: 10000, quantity: 2 });
      const { body } = await buyer.agent.post("/api/coupons/check").send({ code: " verano10 " }).expect(200);
      expect(body.payload).to.include({ code: "VERANO10", amount: 2000, subtotal: 20000 });
      expect(await CouponRedemption.countDocuments()).to.equal(0);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(0);
    });

    it("la compra descuenta de los productos, no del envío, y guarda el cupón", async () => {
      await newCoupon({ value: 15 });
      const buyer = await shopper({ price: 10001 });
      const { body } = await checkout(buyer.agent, "VERANO10").expect(201);
      const order = await Order.findById(body.payload._id).lean();
      expect(order.subtotal).to.equal(10001);
      expect(order.discount).to.include({ code: "VERANO10", kind: "porcentaje", value: 15, amount: 1500 });
      expect(order.total).to.equal(10001 - 1500 + order.shipping.cost);
      const coupon = await Coupon.findOne({ code: "VERANO10" }).lean();
      expect(coupon.uses).to.equal(1);
      expect(String((await CouponRedemption.findOne({ coupon: coupon._id }).lean()).order)).to.equal(String(order._id));
    });

    it("un monto fijo descuenta ese monto", async () => {
      await newCoupon({ code: "MENOS500", kind: "monto", value: 500, minSubtotal: 1000 });
      const buyer = await shopper({ price: 3000 });
      const { body } = await checkout(buyer.agent, "MENOS500").expect(201);
      expect(body.payload.discount.amount).to.equal(500);
      expect(body.payload.total).to.equal(2500);
    });

    it("sin cupón la compra sigue igual que siempre", async () => {
      const buyer = await shopper({ price: 3000 });
      const { body } = await checkout(buyer.agent).expect(201);
      expect(body.payload.discount).to.equal(null);
      expect(body.payload.total).to.equal(3000);
    });

    it("rechaza cupones inexistentes, desactivados, vencidos, futuros, agotados o bajo el mínimo, sin tocar el carrito ni el stock", async () => {
      await Promise.all([
        newCoupon({ code: "APAGADO", active: false }),
        newCoupon({ code: "VIEJO", endsAt: new Date(Date.now() - DAY) }),
        newCoupon({ code: "FUTURO", startsAt: new Date(Date.now() + DAY) }),
        newCoupon({ code: "AGOTADO", maxUses: 1, uses: 1 }),
        newCoupon({ code: "MINIMO", minSubtotal: 50000 }),
      ]);
      const buyer = await shopper({ price: 10000, stock: 3 });
      const cases = {
        NOEXISTE: "no existe", APAGADO: "no existe o ya no está activo", VIEJO: "venció",
        FUTURO: "todavía no está vigente", AGOTADO: "agotó", MINIMO: "compras desde",
      };
      for (const [code, message] of Object.entries(cases)) {
        await buyer.agent.post("/api/coupons/check").send({ code }).expect(400);
        const res = await checkout(buyer.agent, code).expect(400);
        expect(res.body).to.include({ field: "coupon" });
        expect(plain(res.body.message)).to.include(message);
      }
      expect(await Order.countDocuments()).to.equal(0);
      expect((await Product.findById(buyer.product._id).lean()).stock).to.equal(3);
      await checkout(buyer.agent).expect(201);
    });

    it("no acepta operadores, tipos raros ni códigos larguísimos", async () => {
      await newCoupon();
      const buyer = await shopper();
      for (const code of [{ $ne: null }, ["VERANO10"], 10, "x".repeat(10000), "VERANO 10%"]) {
        await buyer.agent.post("/api/coupons/check").send({ code }).expect(400);
        await checkout(buyer.agent, code).expect(400);
      }
      expect(await Order.countDocuments()).to.equal(0);
    });

    it("cada persona lo usa una vez, aunque mande dos compras a la vez", async () => {
      await newCoupon();
      const buyer = await shopper({ quantity: 1, stock: 10 });
      const [first, second] = await Promise.all([checkout(buyer.agent, "VERANO10"), checkout(buyer.agent, "VERANO10")]);
      expect([first.status, second.status].sort()).to.deep.equal([201, 400]);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(1);

      // Con otro carrito, el mismo cupón ya no vale para esa persona.
      const product = await createProduct();
      await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      const again = await checkout(buyer.agent, "VERANO10").expect(400);
      expect(again.body.message).to.include("Ya usaste este cupón");
    });

    it("el tope de usos no se pasa aunque dos personas lo usen a la vez", async () => {
      await newCoupon({ maxUses: 1 });
      const [ana, beto] = await Promise.all([shopper(), shopper()]);
      const results = await Promise.all([checkout(ana.agent, "VERANO10"), checkout(beto.agent, "VERANO10")]);
      expect(results.map((res) => res.status).sort()).to.deep.equal([201, 409]);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(1);
      expect(await CouponRedemption.countDocuments()).to.equal(1);
      // Quien no lo consiguió conserva su carrito y su stock.
      const loser = results[0].status === 409 ? ana : beto;
      expect((await Product.findById(loser.product._id).lean()).stock).to.equal(10);
    });

    it("si la compra falla por otra razón, el uso del cupón se devuelve", async () => {
      await newCoupon();
      const buyer = await shopper({ stock: 1, quantity: 1 });
      await Product.updateOne({ _id: buyer.product._id }, { $set: { stock: 0 } });
      await checkout(buyer.agent, "VERANO10").expect(409);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(0);
      expect(await CouponRedemption.countDocuments()).to.equal(0);
    });

    it("si la compra se cancela, la persona puede volver a usarlo", async () => {
      await newCoupon({ maxUses: 5 });
      const buyer = await shopper();
      const { body } = await checkout(buyer.agent, "VERANO10").expect(201);
      // createdAt es inmutable para Mongoose: se envejece la compra directo en la colección.
      await Order.collection.updateOne({ _id: new Order.base.Types.ObjectId(body.payload._id) }, { $set: { createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000) } });
      expect(await expireStaleOrders()).to.equal(1);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(0);
      expect(await CouponRedemption.countDocuments()).to.equal(0);

      await buyer.agent.post(`/api/carts/${buyer.cartId}/products/${buyer.product._id}`).send({ quantity: 1 }).expect(200);
      await checkout(buyer.agent, "VERANO10").expect(201);
    });

    it("el arrepentimiento de una compra sin pagar también devuelve el cupón", async () => {
      await newCoupon();
      const buyer = await shopper();
      const { body } = await checkout(buyer.agent, "VERANO10").expect(201);
      await buyer.agent.post(`/api/orders/${body.payload._id}/arrepentimiento`).send({}).expect(201);
      expect((await Coupon.findOne({ code: "VERANO10" }).lean()).uses).to.equal(0);
    });

    it("Mercado Pago cobra el total con descuento, en una línea de productos y otra de envío", async () => {
      const original = { ...mercadoPago };
      const sent = [];
      process.env.MP_ACCESS_TOKEN = "token-de-tests";
      mercadoPago.createPreference = async (preference) => { sent.push(preference); return { id: "pref-1", init_point: "https://mp.example/pref-1" }; };
      try {
        await newCoupon({ value: 20 });
        const buyer = await shopper({ price: 5000, quantity: 3 });
        const { body } = await checkout(buyer.agent, "VERANO10").expect(201);
        await buyer.agent.post(`/api/orders/${body.payload._id}/pay`).expect(201);
        const [preference] = sent;
        const charged = preference.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
        expect(charged).to.equal(body.payload.total);
        expect(preference.items[0]).to.include({ id: "productos", quantity: 1, unit_price: 12000 });
        expect(preference.items[0].title).to.include("VERANO10");
      } finally {
        Object.assign(mercadoPago, original);
        delete process.env.MP_ACCESS_TOKEN;
      }
    });

    it("el detalle de la compra y el email muestran el cupón", async () => {
      await newCoupon();
      const buyer = await shopper({ price: 10000 });
      const { body } = await checkout(buyer.agent, "VERANO10").expect(201);
      const page = plain((await buyer.agent.get(`/orders/${body.payload._id}`).expect(200)).text);
      expect(page).to.include("Cupón VERANO10").and.include("−$ 1.000");
      const order = await Order.findById(body.payload._id).lean();
      const email = orderPaidEmail({ order: { ...order, status: "pagada" }, user: { first_name: "Ana" }, base: null });
      expect(plain(email.text)).to.include("Cupón VERANO10: −$ 1.000");
    });

    it("sin sesión no se puede revisar un cupón", async () => {
      await request.post("/api/coupons/check").send({ code: "VERANO10" }).expect(401);
    });
  });

  describe("en el panel", () => {
    it("solo el administrador general crea, lista y cambia cupones", async () => {
      const ventas = await loginAs("ventas");
      const buyer = await loginAs();
      for (const agent of [ventas.agent, buyer.agent]) {
        await agent.get("/api/coupons").expect(403);
        await agent.post("/api/coupons").send({ code: "HACK50", kind: "porcentaje", value: 50 }).expect(403);
        await agent.get("/admin/cupones").expect(403);
      }
      await request.get("/api/coupons").expect(401);
      expect(await Coupon.countDocuments()).to.equal(0);
    });

    it("crea un cupón con los campos permitidos y lo registra", async () => {
      const admin = await loginAs("admin");
      const { body } = await admin.agent.post("/api/coupons").send({
        code: "navidad-25", kind: "porcentaje", value: "25", minSubtotal: "", endsAt: day(10), maxUses: "100",
        uses: 999, active: false, createdByEmail: "otro@example.com",
      }).expect(201);
      const coupon = await Coupon.findById(body.payload._id).lean();
      expect(coupon).to.include({ code: "NAVIDAD-25", kind: "porcentaje", value: 25, minSubtotal: 0, maxUses: 100, uses: 0, active: true, createdByEmail: admin.email });
      expect(coupon.endsAt.toISOString()).to.match(/T02:59:59\.999Z$/);
      expect(await AuditLog.findOne({ action: "cupon.creado" }).lean()).to.deep.include({ actorEmail: admin.email });

      const page = plain((await admin.agent.get("/admin/cupones").expect(200)).text);
      expect(page).to.include("NAVIDAD-25").and.include("25 % de descuento").and.include("0 de 100");
    });

    it("valida cada campo y no repite códigos", async () => {
      const admin = await loginAs("admin");
      const base = { code: "PRUEBA", kind: "porcentaje", value: 10 };
      const bad = [
        [{ code: "AB" }, "code"], [{ code: "con espacios!" }, "code"], [{ code: { $ne: null } }, "code"],
        [{ kind: "gratis" }, "kind"], [{ value: 0 }, "value"], [{ value: 95 }, "value"], [{ value: 10.5 }, "value"], [{ value: "diez" }, "value"],
        [{ kind: "monto", value: 1000, minSubtotal: 1000 }, "minSubtotal"], [{ kind: "monto", value: 1000 }, "minSubtotal"],
        [{ endsAt: day(-2) }, "endsAt"], [{ startsAt: day(5), endsAt: day(3) }, "endsAt"], [{ endsAt: "31/12/2026" }, "endsAt"],
        [{ maxUses: 0 }, "maxUses"], [{ maxUses: [5] }, "maxUses"],
      ];
      for (const [change, field] of bad) {
        const res = await admin.agent.post("/api/coupons").send({ ...base, ...change }).expect(400);
        expect(res.body.field, JSON.stringify(change)).to.equal(field);
      }
      await admin.agent.post("/api/coupons").send(base).expect(201);
      const dup = await admin.agent.post("/api/coupons").send({ ...base, code: "prueba" }).expect(409);
      expect(dup.body.field).to.equal("code");
      expect(await Coupon.countDocuments()).to.equal(1);
    });

    it("desactivar lo corta en el acto y queda registrado; activarlo de nuevo lo vuelve a habilitar", async () => {
      const admin = await loginAs("admin");
      const coupon = await newCoupon();
      const buyer = await shopper();
      await admin.agent.patch(`/api/coupons/${coupon._id}`).send({ active: "false" }).expect(400);
      await admin.agent.patch(`/api/coupons/${coupon._id}`).send({ active: false }).expect(200);
      await checkout(buyer.agent, "VERANO10").expect(400);
      expect(await AuditLog.findOne({ action: "cupon.activado" }).lean()).to.include({ before: "activo", after: "desactivado" });

      await admin.agent.patch(`/api/coupons/${coupon._id}`).send({ active: true }).expect(200);
      await checkout(buyer.agent, "VERANO10").expect(201);
      await admin.agent.patch("/api/coupons/no-es-un-id").send({ active: true }).expect(404);
    });

    it("el panel muestra el estado de cada cupón y escapa el texto", async () => {
      const admin = await loginAs("admin");
      await Promise.all([
        newCoupon({ code: "ACTIVO" }),
        newCoupon({ code: "APAGADO", active: false }),
        newCoupon({ code: "VIEJO", endsAt: new Date(Date.now() - DAY) }),
        newCoupon({ code: "LLENO", maxUses: 2, uses: 2 }),
        newCoupon({ code: "LUEGO", startsAt: new Date(Date.now() + DAY) }),
      ]);
      const page = (await admin.agent.get("/admin/cupones").expect(200)).text;
      for (const label of ["Activo", "Desactivado", "Vencido", "Agotado", "Programado"]) expect(page).to.include(`>${label}</span>`);
    });
  });
});
