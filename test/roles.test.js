import { expect } from "chai";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import AuditLog from "../src/models/auditLog.model.js";
import { createProduct, loginAs, request } from "./helpers.js";

// Compra pagada con envío a domicilio, lista para despachar.
const paidOrder = async (buyerId) => {
  const product = await createProduct({ price: 20000 });
  return Order.create({
    code: `TG-${Math.random().toString(16).slice(2, 10).toUpperCase()}`,
    user: buyerId,
    items: [{ product: product._id, title: product.title, price: 20000, quantity: 1 }],
    subtotal: 20000,
    total: 27900,
    status: "pagada",
    payment: { id: "123", status: "approved", method: "visa" },
    shipping: {
      method: "correo-domicilio", label: "Correo Argentino a domicilio", carrier: "correo-argentino", zone: "caba", cost: 7900,
      contact: { name: "Ana Prueba", phone: "1155550000" },
      address: { street: "Av. Corrientes", number: "1234", city: "CABA", province: "caba", postalCode: "1043" },
      status: "preparando",
    },
  });
};

describe("Roles: comprador, ventas y despacho, administrador general", () => {
  describe("qué puede hacer cada rol", () => {
    it("ventas ve las ventas, los envíos y el detalle de cualquier compra, y despacha", async () => {
      const buyer = await loginAs();
      const order = await paidOrder(buyer.user._id);
      const { agent } = await loginAs("ventas");

      await agent.get("/admin/ventas").expect(200);
      const shipping = await agent.get("/admin/envios").expect(200);
      expect(shipping.text).to.include(order.code);
      const detail = await agent.get(`/orders/${order._id}`).expect(200);
      expect(detail.text).to.include('data-ship-action="despachado"');
      await agent.get(`/api/orders/${order._id}`).expect(200);

      await agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "despachado", trackingNumber: "AB123456789AR" }).expect(200);
      expect((await Order.findById(order._id).lean()).shipping.status).to.equal("despachado");
    });

    it("ventas no toca el catálogo, los ajustes ni los roles", async () => {
      const product = await createProduct();
      const { agent } = await loginAs("ventas");
      const target = await loginAs();

      await agent.get("/admin").expect(403);
      await agent.get("/admin/usuarios").expect(403);
      await agent.post("/api/products").send({ title: "X", code: "X1", price: 1, stock: 1, category: "mouse" }).expect(403);
      await agent.put(`/api/products/${product._id}`).send({ price: 1 }).expect(403);
      await agent.delete(`/api/products/${product._id}`).expect(403);
      await agent.put("/api/settings/payments").send({ installments: { enabled: true, max: 3 } }).expect(403);
      await agent.put("/api/settings/shipping").send({}).expect(403);
      await agent.patch(`/api/users/${target.user._id}/role`).send({ role: "ventas" }).expect(403);

      expect((await User.findById(target.user._id).lean()).role).to.equal("user");
    });

    it("el panel de envíos no le muestra las tarifas a ventas, y sí al administrador", async () => {
      const ventas = await loginAs("ventas");
      const admin = await loginAs("admin");
      const forVentas = await ventas.agent.get("/admin/envios").expect(200);
      expect(forVentas.text).to.not.include("data-shipping-settings");
      expect(forVentas.text).to.not.include('href="/admin/usuarios"').and.not.include('href="/admin" ');
      const forAdmin = await admin.agent.get("/admin/envios").expect(200);
      expect(forAdmin.text).to.include("data-shipping-settings").and.include('href="/admin/usuarios"');
    });

    it("el encabezado lleva a ventas a su panel y al comprador no le muestra ninguno", async () => {
      const ventas = await loginAs("ventas");
      const buyer = await loginAs();
      expect((await ventas.agent.get("/").expect(200)).text).to.include('href="/admin/ventas"').and.include("Panel de ventas");
      const home = await buyer.agent.get("/").expect(200);
      expect(home.text).to.not.include("Panel de ventas").and.not.include("Panel de administración");
    });

    it("un comprador no ve el panel ni compras ajenas, y no despacha", async () => {
      const owner = await loginAs();
      const order = await paidOrder(owner.user._id);
      const { agent } = await loginAs();

      await agent.get("/admin/ventas").expect(403);
      await agent.get("/admin/envios").expect(403);
      await agent.get(`/orders/${order._id}`).expect(404);
      await agent.get(`/api/orders/${order._id}`).expect(404);
      await agent.patch(`/api/orders/${order._id}/shipping`).send({ status: "despachado", trackingNumber: "AB123456789AR" }).expect(403);
      await request.patch(`/api/orders/${order._id}/shipping`).send({ status: "despachado" }).expect(401);
      expect((await Order.findById(order._id).lean()).shipping.status).to.equal("preparando");
    });
  });

  describe("cambiar roles desde el panel", () => {
    it("el administrador da el rol de ventas, aplica en el próximo pedido y queda registrado", async () => {
      const admin = await loginAs("admin");
      const person = await loginAs();
      await person.agent.get("/admin/ventas").expect(403);

      const res = await admin.agent.patch(`/api/users/${person.user._id}/role`).send({ role: "ventas" }).expect(200);
      expect(res.body.payload).to.include({ role: "ventas", roleLabel: "Ventas y despacho" });
      // Sin volver a iniciar sesión: el rol se lee de la base en cada pedido.
      await person.agent.get("/admin/ventas").expect(200);

      const [entry] = await AuditLog.find().lean();
      expect(entry).to.include({ action: "rol.cambiado", actorEmail: admin.email, before: "user", after: "ventas" });
      expect(entry.target.label).to.equal(person.email);
      expect(entry.actor.toString()).to.equal(admin.user._id.toString());

      await admin.agent.patch(`/api/users/${person.user._id}/role`).send({ role: "user" }).expect(200);
      await person.agent.get("/admin/ventas").expect(403);
      expect(await AuditLog.countDocuments()).to.equal(2);
    });

    it("dar un rol que ya tiene no cambia nada ni suma al registro", async () => {
      const admin = await loginAs("admin");
      const person = await loginAs("ventas");
      const res = await admin.agent.patch(`/api/users/${person.user._id}/role`).send({ role: "ventas" }).expect(200);
      expect(res.body.message).to.include("ya era");
      expect(await AuditLog.countDocuments()).to.equal(0);
    });

    it("no se puede crear ni quitar un administrador general desde el panel, ni cambiar el rol propio", async () => {
      const admin = await loginAs("admin");
      const other = await loginAs("admin");
      const person = await loginAs();

      await admin.agent.patch(`/api/users/${person.user._id}/role`).send({ role: "admin" }).expect(400);
      await admin.agent.patch(`/api/users/${other.user._id}/role`).send({ role: "user" }).expect(403);
      await admin.agent.patch(`/api/users/${admin.user._id}/role`).send({ role: "ventas" }).expect(403);

      const roleOf = async (account) => (await User.findById(account.user._id).lean()).role;
      expect([await roleOf(admin), await roleOf(other), await roleOf(person)]).to.deep.equal(["admin", "admin", "user"]);
      expect(await AuditLog.countDocuments()).to.equal(0);
    });

    it("rechaza roles inválidos, operadores, campos extra e ids rotos sin tocar la base", async () => {
      const admin = await loginAs("admin");
      const person = await loginAs();
      const url = `/api/users/${person.user._id}/role`;

      for (const body of [{}, { role: "superadmin" }, { role: { $ne: "user" } }, { role: ["ventas"] }, { role: 1 }, { role: "x".repeat(10000) }]) {
        const res = await admin.agent.patch(url).send(body);
        expect(res.status, JSON.stringify(body).slice(0, 40)).to.equal(400);
      }
      await admin.agent.patch("/api/users/no-es-un-id/role").send({ role: "ventas" }).expect(404);
      await admin.agent.patch("/api/users/64b000000000000000000000/role").send({ role: "ventas" }).expect(404);
      // Campos que no son el rol se ignoran: no hay asignación masiva.
      await admin.agent.patch(url).send({ role: "ventas", email: "otro@example.com", sessionVersion: 9 }).expect(200);
      const after = await User.findById(person.user._id).lean();
      expect(after).to.include({ role: "ventas", email: person.email, sessionVersion: 0 });
    });

    it("dos cambios a la vez sobre la misma cuenta dejan un solo registro por cambio real", async () => {
      const admin = await loginAs("admin");
      const person = await loginAs();
      const url = `/api/users/${person.user._id}/role`;
      const results = await Promise.all([1, 2, 3].map(() => admin.agent.patch(url).send({ role: "ventas" })));
      expect(results.every((res) => [200, 409].includes(res.status))).to.equal(true);
      expect(await AuditLog.countDocuments()).to.equal(1);
      expect((await User.findById(person.user._id).lean()).role).to.equal("ventas");
    });
  });

  describe("pantalla de usuarios", () => {
    it("muestra el equipo, busca por el principio del email y lista los cambios", async () => {
      const admin = await loginAs("admin");
      const ventas = await loginAs("ventas");
      await loginAs("user");
      await User.updateOne({ _id: ventas.user._id }, { $set: { first_name: "<b>Vale</b>" } });

      const page = await admin.agent.get("/admin/usuarios").expect(200);
      expect(page.text).to.include(ventas.email).and.include("Quitar rol de ventas");
      expect(page.text).to.include("&lt;b&gt;Vale&lt;/b&gt;").and.not.include("<b>Vale</b>");
      // El propio administrador aparece sin botón.
      expect(page.text).to.include("Tu cuenta");

      const search = await admin.agent.get(`/admin/usuarios?q=${encodeURIComponent(ventas.email.slice(0, 9))}`).expect(200);
      expect(search.text).to.include("Resultados");
    });

    it("una búsqueda con caracteres de regex u operadores no rompe ni trae de más", async () => {
      const admin = await loginAs("admin");
      for (const q of ["(a+)+$", ".*", "[", "x".repeat(500)]) {
        const res = await admin.agent.get(`/admin/usuarios?q=${encodeURIComponent(q)}`).expect(200);
        expect(res.text).to.include("Ninguna cuenta");
      }
      await admin.agent.get("/admin/usuarios?q[$ne]=x").expect(200);
    });

    it("las cuentas creadas antes de los roles nuevos siguen entrando como siempre", async () => {
      const legacy = await loginAs();
      await User.collection.updateOne({ _id: legacy.user._id }, { $unset: { role: "" } });
      const res = await legacy.agent.get("/orders").expect(200);
      expect(res.text).to.not.include("Panel de ventas");
      await legacy.agent.get("/admin/ventas").expect(403);
    });
  });
});
