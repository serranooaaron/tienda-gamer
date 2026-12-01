import { expect } from "chai";
import mongoose from "mongoose";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import { SALES_PAGE_SIZE, readSalesFilters, salesReport, startOfTodayAR } from "../src/services/sales.service.js";
import { loginAs, request } from "./helpers.js";

const DAY = 24 * 60 * 60 * 1000;
let counter = 0;

// Inserta una compra con la fecha exacta que el test necesita (sin pasar por los timestamps de Mongoose).
const insertOrder = async ({ user, status = "pagada", total = 100, items, createdAt = new Date(), payment, code } = {}) => {
  counter += 1;
  const doc = {
    code: code ?? `TG-TEST${String(counter).padStart(4, "0")}`,
    user: user._id,
    items: items ?? [{ product: new mongoose.Types.ObjectId(), title: "Mouse", price: total, quantity: 1 }],
    total,
    payment: payment ?? { id: null, method: null, status: null },
    createdAt,
    updatedAt: createdAt,
  };
  if (status) doc.status = status;
  const { insertedId } = await Order.collection.insertOne(doc);
  return insertedId;
};

describe("Panel de ventas", () => {
  afterEach(async () => {
    await Order.deleteMany({});
  });

  describe("Permisos", () => {
    it("sin sesión lleva al login, un cliente recibe 403 y un administrador la ve", async () => {
      const anon = await request.get("/admin/ventas").expect(302);
      expect(anon.headers.location).to.match(/^\/login\?next=/);
      const { agent: customer } = await loginAs();
      await customer.get("/admin/ventas").expect(403);
      const { agent: admin } = await loginAs("admin");
      const page = await admin.get("/admin/ventas").expect(200);
      expect(page.text).to.include("<h1>Ventas</h1>");
      expect(page.text).to.match(/<a href="\/admin\/ventas" aria-current="page">Ventas<\/a>/);
    });

    it("el panel de productos enlaza a Ventas", async () => {
      const { agent } = await loginAs("admin");
      const page = await agent.get("/admin").expect(200);
      expect(page.text).to.match(/<a href="\/admin" aria-current="page">Productos<\/a>/).and.include('href="/admin/ventas"');
    });
  });

  describe("Resumen", () => {
    it("cuenta solo lo pagado como ingreso, y separa pendientes, canceladas y compras viejas", async () => {
      const { user } = await loginAs();
      const recent = new Date(Date.now() - 2 * DAY);
      await insertOrder({ user, total: 200, createdAt: recent, items: [{ product: new mongoose.Types.ObjectId(), title: "Mouse", price: 100, quantity: 2 }] });
      await insertOrder({ user, total: 300, createdAt: recent });
      await insertOrder({ user, status: "pendiente", total: 999, createdAt: recent });
      await insertOrder({ user, status: "cancelada", total: 888, createdAt: recent });
      await insertOrder({ user, status: null, total: 50, createdAt: recent });
      await insertOrder({ user, total: 1000, createdAt: new Date(Date.now() - 40 * DAY) });

      const month = await salesReport(readSalesFilters({}));
      expect(month.summary).to.include({ revenue: 500, paid: 2, averageTicket: 250, units: 3, pending: 1, cancelled: 1, orders: 5 });
      expect(month.total).to.equal(5);

      const all = await salesReport(readSalesFilters({ periodo: "todo" }));
      expect(all.summary).to.include({ revenue: 1500, paid: 3, orders: 6 });
    });

    it("lo más vendido ordena por unidades pagadas y no cuenta compras sin pagar", async () => {
      const { user } = await loginAs();
      const teclado = new mongoose.Types.ObjectId();
      const mouse = new mongoose.Types.ObjectId();
      await insertOrder({ user, total: 300, items: [{ product: teclado, title: "Teclado", price: 100, quantity: 3 }] });
      await insertOrder({ user, total: 100, items: [{ product: mouse, title: "Mouse", price: 50, quantity: 2 }] });
      await insertOrder({ user, status: "pendiente", total: 500, items: [{ product: mouse, title: "Mouse", price: 50, quantity: 10 }] });

      const { summary } = await salesReport(readSalesFilters({}));
      expect(summary.topProducts).to.deep.equal([
        { title: "Teclado", units: 3, revenue: 300 },
        { title: "Mouse", units: 2, revenue: 100 },
      ]);
    });

    it("\"hoy\" empieza a las 00:00 de Argentina", async () => {
      // 30/11 a las 02:00 UTC son las 23:00 del 29/11 en Argentina.
      expect(startOfTodayAR(new Date("2026-11-30T02:00:00Z")).toISOString()).to.equal("2026-11-29T03:00:00.000Z");
      expect(startOfTodayAR(new Date("2026-11-30T15:00:00Z")).toISOString()).to.equal("2026-11-30T03:00:00.000Z");

      const { user } = await loginAs();
      const now = new Date("2026-11-30T15:00:00Z");
      const start = startOfTodayAR(now);
      await insertOrder({ user, total: 100, createdAt: new Date(start.getTime() - 60_000) });
      await insertOrder({ user, total: 200, createdAt: new Date(start.getTime() + 60_000) });
      const today = await salesReport(readSalesFilters({ periodo: "hoy" }), now);
      expect(today.summary.revenue).to.equal(200);
      expect(today.total).to.equal(1);
    });
  });

  describe("Filtros y búsqueda", () => {
    it("filtra por estado, incluidas las compras de demostración", async () => {
      const { user } = await loginAs();
      await insertOrder({ user });
      await insertOrder({ user, status: "pendiente" });
      await insertOrder({ user, status: null, code: "TG-DEMO0001" });

      const paid = await salesReport(readSalesFilters({ estado: "pagada" }));
      expect(paid.orders.map((order) => order.status)).to.deep.equal(["pagada"]);
      const demo = await salesReport(readSalesFilters({ estado: "demo" }));
      expect(demo.orders.map((order) => order.code)).to.deep.equal(["TG-DEMO0001"]);
      // El resumen es del período completo, sin el filtro de estado.
      expect(paid.summary.orders).to.equal(3);
    });

    it("busca por número de compra, email o nombre del cliente", async () => {
      const { user: ana } = await loginAs();
      await User.updateOne({ _id: ana._id }, { first_name: "Ana", last_name: "Ríos", email: "ana.rios@example.com" });
      const { user: beto } = await loginAs();
      await insertOrder({ user: ana, code: "TG-AAAA1111" });
      await insertOrder({ user: beto, code: "TG-BBBB2222" });

      const byCode = await salesReport(readSalesFilters({ q: "bbbb22" }));
      expect(byCode.orders.map((order) => order.code)).to.deep.equal(["TG-BBBB2222"]);
      const byEmail = await salesReport(readSalesFilters({ q: "ANA.RIOS@" }));
      expect(byEmail.orders.map((order) => order.code)).to.deep.equal(["TG-AAAA1111"]);
      const byName = await salesReport(readSalesFilters({ q: "Ríos" }));
      expect(byName.orders).to.have.length(1);
    });

    it("ignora filtros inválidos, operadores y caracteres especiales", async () => {
      expect(readSalesFilters({ periodo: "siempre", estado: "robada", q: { $ne: null }, page: "-3" })).to.deep.equal({ period: "30d", status: "", q: "", page: 1 });
      expect(readSalesFilters({ estado: ["pagada"], page: "99999" })).to.include({ status: "", page: 1000 });
      expect(readSalesFilters({ q: "x".repeat(500) }).q).to.have.length(60);

      const { user } = await loginAs();
      await insertOrder({ user });
      const { agent } = await loginAs("admin");
      const odd = await agent.get(`/admin/ventas?q=${encodeURIComponent("(.*)[")}`).expect(200);
      expect(odd.text).to.include("No hay compras con estos filtros");
      await agent.get("/admin/ventas?q[$ne]=x&estado[$gt]=&periodo=hoy&page=abc").expect(200);
    });
  });

  describe("Listado", () => {
    it("muestra cliente, unidades, estado y medio de pago, con el texto escapado", async () => {
      const { user } = await loginAs();
      await User.updateOne({ _id: user._id }, { first_name: "<script>alert(1)</script>", last_name: "Pérez" });
      await insertOrder({ user, total: 200, code: "TG-PAGO0001", payment: { id: "191430184021", method: "master", status: "approved" } });
      const { agent } = await loginAs("admin");

      const page = await agent.get("/admin/ventas").expect(200);
      expect(page.text).to.include("&lt;script&gt;alert(1)&lt;/script&gt; Pérez").and.not.include("<script>alert(1)");
      expect(page.text).to.include("TG-PAGO0001").and.include("Mastercard").and.include("N.º 191430184021");
      expect(page.text).to.include('<span class="badge badge--ok">Pagada</span>');
      expect(page.text).to.match(/href="\/orders\/[a-f0-9]{24}"/);
    });

    it("una compra de una cuenta borrada se sigue viendo", async () => {
      const { user } = await loginAs();
      await insertOrder({ user, code: "TG-HUERF001" });
      await User.deleteOne({ _id: user._id });
      const { agent } = await loginAs("admin");
      const page = await agent.get("/admin/ventas").expect(200);
      expect(page.text).to.include("TG-HUERF001").and.include("Cuenta borrada");
    });

    it("pagina de a 25, conserva los filtros en los links y ajusta una página que no existe", async () => {
      const { user } = await loginAs();
      for (let i = 0; i < SALES_PAGE_SIZE + 5; i += 1) await insertOrder({ user, createdAt: new Date(Date.now() - i * 60_000) });
      const { agent } = await loginAs("admin");

      const first = await agent.get("/admin/ventas?estado=pagada").expect(200);
      expect(first.text.match(/class="sales-table__code"/g)).to.have.length(SALES_PAGE_SIZE);
      expect(first.text).to.include("página 1 de 2");
      expect(first.text).to.include('href="/admin/ventas?periodo&#x3D;30d&amp;estado&#x3D;pagada&amp;page&#x3D;2"');

      const last = await agent.get("/admin/ventas?estado=pagada&page=999").expect(200);
      expect(last.text.match(/class="sales-table__code"/g)).to.have.length(5);
      expect(last.text).to.include("página 2 de 2");
    });

    it("el administrador abre el detalle de una compra ajena desde el listado", async () => {
      const { user } = await loginAs();
      const id = await insertOrder({ user, code: "TG-DETA0001" });
      const { agent } = await loginAs("admin");
      const detail = await agent.get(`/orders/${id}`).expect(200);
      expect(detail.text).to.include("TG-DETA0001");
    });
  });
});
