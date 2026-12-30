import { expect } from "chai";
import mongoose from "mongoose";
import app from "../src/app.js";
import Cart from "../src/models/cart.model.js";
import Product from "../src/models/product.model.js";
import ProductImage from "../src/models/productImage.model.js";
import User from "../src/models/user.model.js";
import { createProduct, loginAs, request } from "./helpers.js";

// Texto interno que nunca puede llegar a quien visita la tienda.
const INTERNAL = "falla-interna-de-la-base";
const boom = () => {
  throw new Error(INTERNAL);
};

// Reemplaza un método mientras dura la acción y lo devuelve como estaba, aunque el test falle.
const withStub = async (target, name, fake, action) => {
  const own = Object.hasOwn(target, name);
  const original = target[name];
  target[name] = fake;
  try {
    return await action();
  } finally {
    if (own) target[name] = original;
    else delete target[name];
  }
};

// Junta lo que se escribe en el registro de errores en lugar de mostrarlo.
const captureLog = async (action) => {
  const lines = [];
  const result = await withStub(console, "error", (...parts) => lines.push(parts.map((part) => part?.stack ?? String(part)).join(" ")), action);
  return { result, log: lines.join("\n") };
};

const expectApiError = (res, status) => {
  expect(res.status, res.text).to.equal(status);
  expect(res.headers["content-type"]).to.include("application/json");
  expect(res.body.status).to.equal("error");
  expect(res.body.message).to.be.a("string").and.not.equal("");
  expect(res.headers["cache-control"]).to.equal("no-store");
  expect(res.text).to.not.match(/SyntaxError|node_modules|Bad Request|<html/);
};

const expectErrorPage = (res, status) => {
  expect(res.status).to.equal(status);
  expect(res.headers["content-type"]).to.include("text/html");
  expect(res.text).to.include('<html lang="es">').and.to.include("site-header").and.to.include(`<h1>${status}</h1>`);
  expect(res.text).to.not.match(/node_modules|<pre>/);
};

describe("Manejo de errores", () => {
  describe("Pedidos que no se pueden leer", () => {
    const login = () => request.post("/api/sessions/login").type("json");

    it("los datos mal formados responden 400 en español, sin detalles internos", async () => {
      for (const body of ['{"email":', "null", "no es json"]) {
        const res = await login().send(body);
        expectApiError(res, 400);
        expect(res.body.message).to.equal("No pudimos leer los datos enviados");
      }
    });

    it("los datos demasiado grandes responden 413 y el límite de la importación sigue siendo más alto", async () => {
      const over = (bytes) => JSON.stringify({ email: "x".repeat(bytes) });
      expectApiError(await login().send(over(101 * 1024)), 413);
      expect((await login().send(over(90 * 1024))).status).to.equal(400);

      const { agent } = await loginAs("admin");
      const importFile = (bytes) => agent.post("/api/products/import/preview").type("json").send(over(bytes));
      expect((await importFile(200 * 1024)).status).to.equal(400);
      expectApiError(await importFile(1100 * 1024), 413);
    });

    it("un formato que no se puede leer responde 415", async () => {
      expectApiError(await login().set("Content-Type", "application/json; charset=inventado").send("{}"), 415);
      expectApiError(await login().set("Content-Encoding", "inventado").send("{}"), 415);
    });

    it("una dirección mal escrita responde 400: JSON en la API y la página de la tienda en el resto", async () => {
      expectApiError(await request.get("/api/products/%E0%A4%A"), 400);
      const page = await request.get("/products/%E0%A4%A?x=<script>alert(1)</script>");
      expectErrorPage(page, 400);
      expect(page.text).to.include("La dirección no es válida").and.not.include("alert(1)");
    });

    it("no se anotan como fallas del servidor", async () => {
      const { log } = await captureLog(async () => {
        await login().send('{"email":');
        await request.get("/products/%E0%A4%A");
      });
      expect(log).to.equal("");
    });
  });

  it("un pedido sin datos responde qué falta, no un error del servidor", async () => {
    const expectMissing = async (sent, message) => {
      const res = await sent;
      expect(res.status, message).to.equal(400);
      expect(res.body.message).to.include(message);
    };
    await expectMissing(request.post("/api/sessions/login"), "Ingresa email y contraseña");
    await expectMissing(request.post("/api/sessions/register"), "Completa todos los campos");

    const { agent, cartId } = await loginAs();
    const product = await createProduct();
    await agent.post(`/api/carts/${cartId}/products/${product._id}`).send({ quantity: 2 }).expect(200);
    await expectMissing(agent.put(`/api/carts/${cartId}`), "arreglo de productos");
    await expectMissing(agent.put(`/api/carts/${cartId}/products/${product._id}`), "La cantidad");
    const cart = await Cart.findById(cartId).lean();
    expect(cart.products).to.have.length(1);
    expect(cart.products[0].quantity).to.equal(2);
  });

  describe("Fallas inesperadas del servidor", () => {
    it("si no se puede leer la sesión, la API responde un mensaje general y la falla queda anotada", async () => {
      const { agent } = await loginAs();
      const { result, log } = await captureLog(() => withStub(User, "findById", boom, () => agent.get("/api/products?clave=privada")));
      expectApiError(result, 500);
      expect(result.text).to.not.include(INTERNAL);
      expect(log).to.include("GET /api/products").and.to.include(INTERNAL).and.not.include("privada");
    });

    it("una página muestra el error con el diseño de la tienda y deja volver a intentar", async () => {
      const { agent } = await loginAs();
      const { result, log } = await captureLog(() => withStub(User, "findById", boom, () => agent.get("/ayuda")));
      expectErrorPage(result, 500);
      expect(result.text).to.not.include(INTERNAL);
      expect(result.text).to.include("Volver a intentar");
      expect(log).to.include("GET /ayuda").and.to.include(INTERNAL);
      // En una página que no existe, volver a intentar no cambia nada.
      const missing = await request.get("/no-existe");
      expectErrorPage(missing, 404);
      expect(missing.text).to.not.include("Volver a intentar");
    });

    it("las fallas que cada ruta ya respondía ahora quedan anotadas, con su mensaje de siempre", async () => {
      const { agent, cartId } = await loginAs();
      const cart = await captureLog(() => withStub(Cart, "findById", boom, () => agent.get(`/api/carts/${cartId}`)));
      expect(cart.result.status).to.equal(500);
      expect(cart.result.body).to.deep.equal({ status: "error", message: "Error al traer el carrito" });
      expect(cart.log).to.include(`GET /api/carts/${cartId}`).and.to.include(INTERNAL);

      const page = await captureLog(() => withStub(Product, "aggregate", boom, () => agent.get("/products")));
      expectErrorPage(page.result, 500);
      expect(page.result.text).to.include("No es posible mostrar los productos");
      expect(page.log).to.include("GET /products").and.to.include(INTERNAL);
    });

    it("una foto que falla no queda guardada en el navegador", async () => {
      const url = `/image/subidas/${new mongoose.Types.ObjectId()}.webp`;
      const { result, log } = await captureLog(() => withStub(ProductImage, "findById", boom, () => withStub(ProductImage, "findOne", boom, () => request.get(url))));
      expect(result.status).to.equal(500);
      expect(result.headers["content-type"]).to.include("text/plain");
      expect(result.headers["cache-control"]).to.equal("no-store");
      expect(result.text).to.not.include(INTERNAL);
      expect(log).to.include(url);
    });

    it("si tampoco se puede armar la página de error, responde un texto simple", async () => {
      const { agent } = await loginAs();
      const { result } = await captureLog(() =>
        withStub(User, "findById", boom, () => withStub(app, "render", (_view, _options, done) => done(new Error(INTERNAL)), () => agent.get("/ayuda"))));
      expect(result.status).to.equal(500);
      expect(result.headers["content-type"]).to.include("text/plain");
      expect(result.text).to.include("Tuvimos un problema").and.not.include(INTERNAL);
    });
  });
});
