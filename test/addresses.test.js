import { expect } from "chai";
import mongoose from "mongoose";
import Order from "../src/models/order.model.js";
import User from "../src/models/user.model.js";
import { MAX_ADDRESSES } from "../src/services/addresses.service.js";
import { createProduct, loginAs, request } from "./helpers.js";

const HOUSE = {
  label: "Casa",
  name: "Ana Prueba",
  phone: "351 555-0000",
  street: "Av. Colón",
  number: "1234",
  floor: "3 B",
  city: "Córdoba",
  province: "cordoba",
  postalCode: "5000",
  notes: "Timbre 3",
};
const OFFICE = { ...HOUSE, label: "Trabajo", name: "Portería", street: "Florida", number: "500", floor: "", city: "CABA", province: "caba", postalCode: "1005", notes: "" };

const stored = async (user) => (await User.findById(user._id).select("+addresses").lean()).addresses ?? [];
const add = async (agent, body = HOUSE) => (await agent.post("/api/addresses").send(body).expect(201)).body.payload;

const fillCart = async (agent, cartId) => {
  const product = await createProduct({ price: 20000 });
  await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
};
// Lo que manda el checkout: los datos de la dirección, sin su nombre, más la forma de entrega.
const shippingFrom = ({ label: _label, ...address }, method = "correo-domicilio") => ({ method, ...address });

describe("Direcciones guardadas", () => {
  describe("API", () => {
    it("sin sesión responde 401", async () => {
      const id = new mongoose.Types.ObjectId();
      await request.get("/api/addresses").expect(401);
      await request.post("/api/addresses").send(HOUSE).expect(401);
      await request.put(`/api/addresses/${id}`).send(HOUSE).expect(401);
      await request.put(`/api/addresses/${id}/principal`).expect(401);
      await request.delete(`/api/addresses/${id}`).expect(401);
    });

    it("guarda una dirección limpia y la primera queda como principal", async () => {
      const { agent, user } = await loginAs();
      const first = await add(agent, { ...HOUSE, street: "  Av.   Colón ", postalCode: "x5000abc" });
      expect(first).to.include({ label: "Casa", title: "Casa", street: "Av. Colón", postalCode: "X5000ABC", principal: true });
      const second = await add(agent, OFFICE);
      expect(second.principal).to.equal(false);

      const { body } = await agent.get("/api/addresses").expect(200);
      expect(body.payload.map((item) => [item.title, item.principal])).to.deep.equal([["Casa", true], ["Trabajo", false]]);
      expect(await stored(user)).to.have.length(2);
    });

    it("sin nombre, la dirección se muestra por su calle y altura", async () => {
      const { agent } = await loginAs();
      const { label: _label, ...unnamed } = HOUSE;
      expect(await add(agent, unnamed)).to.include({ label: "", title: "Av. Colón 1234" });
    });

    it("rechaza datos inválidos, dice el campo y no guarda nada", async () => {
      const { agent, user } = await loginAs();
      const cases = [
        [{ ...HOUSE, street: "" }, "street"],
        [{ ...HOUSE, number: undefined }, "number"],
        [{ ...HOUSE, city: "a".repeat(10_000) }, "city"],
        [{ ...HOUSE, province: "narnia" }, "province"],
        [{ ...HOUSE, province: { $ne: null } }, "province"],
        [{ ...HOUSE, postalCode: "50" }, "postalCode"],
        [{ ...HOUSE, phone: "no tengo" }, "phone"],
        [{ ...HOUSE, name: { $gt: "" } }, "name"],
        [{ ...HOUSE, label: "a".repeat(31) }, "label"],
        [{ ...HOUSE, label: ["Casa"] }, "label"],
        [{ ...HOUSE, notes: "a".repeat(201) }, "notes"],
      ];
      for (const [body, field] of cases) {
        const res = await agent.post("/api/addresses").send(body).expect(400);
        expect(res.body.field, JSON.stringify(body).slice(0, 80)).to.equal(field);
      }
      for (const extra of [{ _id: String(new mongoose.Types.ObjectId()) }, { user: "otro" }, { role: "admin" }, { principal: true }]) {
        await agent.post("/api/addresses").send({ ...HOUSE, ...extra }).expect(400);
      }
      await agent.post("/api/addresses").send([HOUSE]).expect(400);
      await agent.post("/api/addresses").expect(400);
      expect(await stored(user)).to.deep.equal([]);
    });

    it("no guarda dos veces la misma, aunque lleguen dos pedidos a la vez", async () => {
      const { agent, user } = await loginAs();
      const results = await Promise.all([1, 2, 3].map(() => agent.post("/api/addresses").send(HOUSE)));
      expect(results.map((res) => res.status).sort()).to.deep.equal([201, 409, 409]);
      expect(await stored(user)).to.have.length(1);
      const again = await agent.post("/api/addresses").send({ ...HOUSE, label: "Otro nombre" }).expect(409);
      expect(again.body.message).to.include("Ya tenés guardada");
    });

    it(`guarda hasta ${MAX_ADDRESSES}, también con pedidos simultáneos`, async () => {
      const { agent, user } = await loginAs();
      const results = await Promise.all(Array.from({ length: MAX_ADDRESSES + 3 }, (_, i) =>
        agent.post("/api/addresses").send({ ...HOUSE, number: String(i + 1) })));
      expect(results.filter((res) => res.status === 201)).to.have.length(MAX_ADDRESSES);
      const rejected = results.filter((res) => res.status === 409);
      expect(rejected).to.have.length(3);
      expect(rejected[0].body.message).to.include(`hasta ${MAX_ADDRESSES}`);
      expect(await stored(user)).to.have.length(MAX_ADDRESSES);
    });

    it("editar cambia los datos y conserva el lugar en la lista", async () => {
      const { agent } = await loginAs();
      const house = await add(agent);
      await add(agent, OFFICE);
      const { body } = await agent.put(`/api/addresses/${house.id}`).send({ ...HOUSE, street: "Belgrano", floor: "" }).expect(200);
      expect(body.payload).to.include({ id: house.id, street: "Belgrano", floor: "", principal: true });
      const { body: list } = await agent.get("/api/addresses").expect(200);
      expect(list.payload.map((item) => item.street)).to.deep.equal(["Belgrano", "Florida"]);
      await agent.put(`/api/addresses/${house.id}`).send({ ...HOUSE, city: "" }).expect(400);
    });

    it("elegir otra como principal la pasa adelante, sin perder ninguna", async () => {
      const { agent } = await loginAs();
      await add(agent);
      const office = await add(agent, OFFICE);
      await agent.put(`/api/addresses/${office.id}/principal`).expect(200);
      const { body } = await agent.get("/api/addresses").expect(200);
      expect(body.payload.map((item) => [item.title, item.principal])).to.deep.equal([["Trabajo", true], ["Casa", false]]);
      expect(body.payload[0].id).to.equal(office.id);
      // Repetirlo no cambia nada.
      await agent.put(`/api/addresses/${office.id}/principal`).expect(200);
      expect((await agent.get("/api/addresses")).body.payload.map((item) => item.title)).to.deep.equal(["Trabajo", "Casa"]);
    });

    it("al borrar la principal, la siguiente ocupa su lugar", async () => {
      const { agent, user } = await loginAs();
      const house = await add(agent);
      await add(agent, OFFICE);
      await agent.delete(`/api/addresses/${house.id}`).expect(200);
      const { body } = await agent.get("/api/addresses").expect(200);
      expect(body.payload.map((item) => [item.title, item.principal])).to.deep.equal([["Trabajo", true]]);
      await agent.delete(`/api/addresses/${house.id}`).expect(404);
      expect(await stored(user)).to.have.length(1);
    });

    it("nadie ve ni toca las direcciones de otra persona", async () => {
      const owner = await loginAs();
      const other = await loginAs();
      const admin = await loginAs("admin");
      const house = await add(owner.agent);
      for (const { agent } of [other, admin]) {
        expect((await agent.get("/api/addresses").expect(200)).body.payload).to.deep.equal([]);
        await agent.put(`/api/addresses/${house.id}`).send(OFFICE).expect(404);
        await agent.put(`/api/addresses/${house.id}/principal`).expect(404);
        await agent.delete(`/api/addresses/${house.id}`).expect(404);
      }
      const [kept] = await stored(owner.user);
      expect(kept.street).to.equal("Av. Colón");
    });

    it("un id que no es válido responde 404", async () => {
      const { agent } = await loginAs();
      await agent.put("/api/addresses/cualquiera").send(HOUSE).expect(404);
      await agent.put("/api/addresses/cualquiera/principal").expect(404);
      await agent.delete("/api/addresses/cualquiera").expect(404);
    });

    it("una cuenta anterior, sin el campo, empieza con la lista vacía y puede guardar", async () => {
      const { agent, user } = await loginAs();
      await User.collection.updateOne({ _id: user._id }, { $unset: { addresses: "" } });
      expect((await agent.get("/api/addresses").expect(200)).body.payload).to.deep.equal([]);
      await agent.get("/perfil").expect(200);
      await add(agent);
      expect(await stored(user)).to.have.length(1);
    });

    it("las direcciones no viajan al leer una cuenta sin pedirlas", async () => {
      const { agent, user } = await loginAs();
      await add(agent);
      expect(await User.findById(user._id).lean()).to.not.have.property("addresses");
      const { body } = await agent.get("/api/sessions/current").expect(200);
      expect(JSON.stringify(body)).to.not.include("Av. Colón");
    });
  });

  describe("al comprar", () => {
    it("el checkout ofrece las guardadas y completa los datos con la principal", async () => {
      const { agent, cartId } = await loginAs();
      await add(agent);
      await add(agent, { ...OFFICE, label: '"><script>alert(1)</script>' });
      await fillCart(agent, cartId);
      const page = await agent.get("/checkout").expect(200);
      expect(page.text).to.include("data-saved-addresses").and.include("Av. Colón 1234, 3 B, Córdoba (5000), Córdoba");
      expect(page.text).to.include("Otra dirección");
      expect(page.text).to.match(/name="street"[^>]*value="Av\. Colón"/);
      expect(page.text).to.match(/<option value="cordoba" data-zone="interior" selected>/);
      expect(page.text).to.not.include("<script>alert(1)");
    });

    it("la principal gana a los datos de la última compra", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      await agent.post("/api/orders").send({ shipping: shippingFrom(OFFICE, "andreani-domicilio") }).expect(201);
      await add(agent);
      await fillCart(agent, cartId);
      const page = await agent.get("/checkout").expect(200);
      expect(page.text).to.match(/value="andreani-domicilio"[^>]*checked/);
      expect(page.text).to.match(/name="street"[^>]*value="Av\. Colón"/).and.not.match(/name="street"[^>]*value="Florida"/);
    });

    it("sin direcciones guardadas no aparece la lista", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      const page = await agent.get("/checkout").expect(200);
      expect(page.text).to.not.include("data-saved-addresses");
      expect(page.text).to.include('name="saveAddress"');
    });

    it("guarda la dirección de la compra solo si la persona lo pide", async () => {
      const { agent, cartId, user } = await loginAs();
      for (const saveAddress of [undefined, false, "true", 1]) {
        await fillCart(agent, cartId);
        await agent.post("/api/orders").send({ shipping: shippingFrom(HOUSE), saveAddress }).expect(201);
      }
      expect(await stored(user)).to.deep.equal([]);

      await fillCart(agent, cartId);
      await agent.post("/api/orders").send({ shipping: shippingFrom(HOUSE), saveAddress: true }).expect(201);
      const [saved] = await stored(user);
      expect(saved).to.include({ label: "", name: "Ana Prueba", phone: "351 555-0000", street: "Av. Colón", number: "1234", floor: "3 B", city: "Córdoba", province: "cordoba", postalCode: "5000", notes: "Timbre 3" });
    });

    it("no la repite, no pasa el tope y la compra se hace igual", async () => {
      const { agent, cartId, user } = await loginAs();
      for (let i = 1; i <= MAX_ADDRESSES; i += 1) await add(agent, { ...HOUSE, number: String(i) });
      for (const number of ["1", "999"]) {
        await fillCart(agent, cartId);
        await agent.post("/api/orders").send({ shipping: shippingFrom({ ...HOUSE, number }), saveAddress: true }).expect(201);
      }
      expect((await stored(user)).map((item) => item.number)).to.deep.equal(["1", "2", "3", "4", "5"]);
      await fillCart(agent, cartId);
      const page = await agent.get("/checkout").expect(200);
      expect(page.text).to.not.include('name="saveAddress"');
    });

    it("a sucursal o con retiro no hay una dirección completa que guardar", async () => {
      const { agent, cartId, user } = await loginAs();
      for (const method of ["correo-sucursal", "retiro-local"]) {
        await fillCart(agent, cartId);
        await agent.post("/api/orders").send({ shipping: shippingFrom(HOUSE, method), saveAddress: true }).expect(201);
      }
      expect(await stored(user)).to.deep.equal([]);
    });

    it("si guardar falla, la compra queda hecha", async () => {
      const { agent, cartId } = await loginAs();
      await fillCart(agent, cartId);
      const { updateOne } = User;
      const { error: logError } = console;
      const logged = [];
      User.updateOne = () => { throw new Error("base caída"); };
      console.error = (...args) => logged.push(args.join(" "));
      let res;
      try {
        res = await agent.post("/api/orders").send({ shipping: shippingFrom(HOUSE), saveAddress: true });
      } finally {
        User.updateOne = updateOne;
        console.error = logError;
      }
      expect(res.status).to.equal(201);
      expect(await Order.exists({ _id: res.body.payload._id })).to.not.equal(null);
      expect(logged.join(" ")).to.include("base caída").and.not.include("Colón");
    });

    it("cambiar o borrar la dirección no toca las compras hechas", async () => {
      const { agent, cartId } = await loginAs();
      const house = await add(agent);
      await fillCart(agent, cartId);
      const { body } = await agent.post("/api/orders").send({ shipping: shippingFrom(HOUSE) }).expect(201);
      await agent.put(`/api/addresses/${house.id}`).send(OFFICE).expect(200);
      await agent.delete(`/api/addresses/${house.id}`).expect(200);
      const order = await Order.findById(body.payload._id).lean();
      expect(order.shipping.address.street).to.equal("Av. Colón");
    });
  });

  describe("Mi perfil", () => {
    it("lista las direcciones escapadas, con la principal marcada", async () => {
      const { agent } = await loginAs();
      await add(agent, { ...HOUSE, label: "<b>Casa</b>", notes: "<img src=x>" });
      await add(agent, OFFICE);
      const page = await agent.get("/perfil").expect(200);
      expect(page.text).to.include('id="direcciones"').and.include("&lt;b&gt;Casa&lt;/b&gt;").and.include("Florida 500, CABA (1005)");
      expect(page.text).to.not.include("<b>Casa</b>").and.not.include("<img src=x>");
      expect(page.text.match(/>Principal</g)).to.have.length(1);
      expect(page.text.match(/data-address-principal=/g)).to.have.length(1);
    });

    it("sin direcciones invita a cargar la primera y al llegar al tope lo explica", async () => {
      const { agent } = await loginAs();
      const empty = await agent.get("/perfil").expect(200);
      expect(empty.text).to.include("Todavía no guardaste direcciones").and.include("data-address-new");
      for (let i = 1; i <= MAX_ADDRESSES; i += 1) await add(agent, { ...HOUSE, number: String(i) });
      const full = await agent.get("/perfil").expect(200);
      expect(full.text).to.include(`Llegaste a las ${MAX_ADDRESSES} direcciones`).and.not.include("data-address-new");
    });
  });
});
