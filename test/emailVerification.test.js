import { expect } from "chai";
import supertest from "supertest";
import app from "../src/app.js";
import User from "../src/models/user.model.js";
import Order from "../src/models/order.model.js";
import EmailVerification from "../src/models/emailVerification.model.js";
import PasswordReset from "../src/models/passwordReset.model.js";
import { forgotLimiter, verifyResendLimiter } from "../src/routes/sessions.route.js";
import { VERIFY_HOURS } from "../src/utils/emailVerification.js";
import { mailer } from "../src/utils/mailer.js";
import { PICKUP, createProduct, loginAs, randomPassword, request, userData } from "./helpers.js";

// Los tests nunca llaman a Brevo: se reemplaza el envío y se guardan los emails.
const originalSend = mailer.send;
let sent;
const waitForEmails = async (count) => {
  for (let i = 0; i < 50 && sent.length < count; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
};
const tokenFrom = (email) => email.text.match(/verificar\?token=([A-Za-z0-9_-]+)/)[1];

// Registra una cuenta por la API, como un cliente real, con la sesión guardada en el agente.
const register = async () => {
  const data = userData();
  const agent = supertest.agent(app);
  await agent.post("/api/sessions/register").send(data).expect(201);
  await waitForEmails(sent.length + 1);
  const user = await User.findOne({ email: data.email }).lean();
  return { ...data, agent, user, token: tokenFrom(sent.at(-1)) };
};
const verify = (token) => request.post("/api/sessions/verify").send({ token });
const fillCart = async (account) => {
  const product = await createProduct({ price: 100, stock: 5 });
  await account.agent.post(`/api/carts/${account.user.cart}/products/${product._id}`).send({ quantity: 1 }).expect(200);
  return product;
};

describe("Confirmar el email", () => {
  beforeEach(() => {
    sent = [];
    mailer.send = async (email) => { sent.push(email); };
    verifyResendLimiter.clear();
    forgotLimiter.clear();
    process.env.APP_URL = "https://tienda.example";
  });
  afterEach(async () => {
    mailer.send = originalSend;
    delete process.env.APP_URL;
    await Promise.all([EmailVerification.deleteMany({}), PasswordReset.deleteMany({})]);
  });

  describe("Registro", () => {
    it("la cuenta nueva queda sin confirmar y recibe el link; en la base queda solo el hash", async () => {
      const account = await register();
      expect(account.user.emailVerified).to.equal(false);
      expect(sent).to.have.length(1);
      expect(sent[0].to).to.equal(account.email);
      expect(sent[0].text).to.include("https://tienda.example/verificar?token=").and.include(`${VERIFY_HOURS} horas`);
      const stored = await EmailVerification.findOne({ user: account.user._id }).lean();
      expect(stored.tokenHash).to.match(/^[a-f0-9]{64}$/).and.not.equal(account.token);
    });

    it("si el email falla, la cuenta se crea igual", async () => {
      mailer.send = async () => { throw new Error("Brevo caído"); };
      const errors = [];
      const originalError = console.error;
      console.error = (message) => errors.push(message);
      const data = userData();
      try {
        await request.post("/api/sessions/register").send(data).expect(201);
        await new Promise((resolve) => setTimeout(resolve, 80));
      } finally {
        console.error = originalError;
      }
      expect(await User.exists({ email: data.email })).to.not.equal(null);
      expect(errors.join(" ")).to.include("Brevo caído");
    });

    it("el registro no acepta emailVerified desde el formulario", async () => {
      const data = userData({ emailVerified: true });
      await request.post("/api/sessions/register").send(data).expect(201);
      expect((await User.findOne({ email: data.email }).lean()).emailVerified).to.equal(false);
    });
  });

  describe("Qué frena", () => {
    it("sin confirmar arma el carrito pero no puede comprar ni pagar", async () => {
      const account = await register();
      const product = await fillCart(account);
      const res = await account.agent.post("/api/orders").send(PICKUP).expect(403);
      expect(res.body.code).to.equal("EMAIL_NOT_VERIFIED");
      expect(res.body.message).to.include(account.email);
      await account.agent.post(`/api/orders/${product._id}/pay`).expect(403);
      expect(await Order.countDocuments()).to.equal(0);
      // El stock no se reservó.
      expect((await product.constructor.findById(product._id).lean()).stock).to.equal(5);
    });

    it("las cuentas anteriores a la verificación cuentan como confirmadas", async () => {
      const account = await loginAs();
      expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(undefined);
      const product = await createProduct({ price: 100, stock: 5 });
      await account.agent.post(`/api/carts/${account.cartId}/products/${product._id}`).send({ quantity: 1 }).expect(200);
      await account.agent.post("/api/orders").send(PICKUP).expect(201);
      const page = await account.agent.get("/products").expect(200);
      expect(page.text).to.not.include("data-verify-alert");
    });

    it("sin confirmar ve el aviso, el checkout ofrece reenviar el email y Mi perfil lo marca", async () => {
      const account = await register();
      await fillCart(account);
      const page = await account.agent.get("/products").expect(200);
      expect(page.text).to.include("data-verify-alert").and.include(account.email);
      const checkout = await account.agent.get("/checkout").expect(200);
      expect(checkout.text).to.include("Confirma tu email para pagar").and.not.include("data-confirm-order");
      const profile = await account.agent.get("/perfil").expect(200);
      expect(profile.text).to.include("Sin confirmar");
    });
  });

  describe("Confirmar con el link", () => {
    it("la página del link muestra el botón, no confirma sola y no envía el token a otros sitios", async () => {
      const account = await register();
      const page = await request.get(`/verificar?token=${account.token}`).expect(200);
      expect(page.headers["referrer-policy"]).to.equal("no-referrer");
      expect(page.text).to.include("data-verify-form").and.include(account.email);
      expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(false);
    });

    it("confirma sin sesión, deja comprar y el link no sirve dos veces", async () => {
      const account = await register();
      const res = await verify(account.token).expect(200);
      expect(res.body.message).to.include("confirmado");
      expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(true);
      expect(await EmailVerification.countDocuments({ user: account.user._id })).to.equal(0);

      await fillCart(account);
      await account.agent.post("/api/orders").send(PICKUP).expect(201);
      await verify(account.token).expect(400);
      const page = await request.get(`/verificar?token=${account.token}`).expect(200);
      expect(page.text).to.include("El link venció o ya se usó");
    });

    it("de dos confirmaciones simultáneas con el mismo link, sirve una", async () => {
      const account = await register();
      const results = await Promise.all([verify(account.token), verify(account.token)]);
      expect(results.map((result) => result.status).sort()).to.deep.equal([200, 400]);
    });

    it("rechaza links vencidos, inventados o que no son texto", async () => {
      const account = await register();
      await EmailVerification.updateOne({ user: account.user._id }, { expiresAt: new Date(Date.now() - 1000) });
      await verify(account.token).expect(400);
      await verify("a".repeat(43)).expect(400);
      await verify({ $ne: null }).expect(400);
      await verify(["x"]).expect(400);
      await verify("../../etc/passwd").expect(400);
      expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(false);
    });

    it("recuperar la contraseña con el link del email también confirma la cuenta", async () => {
      const account = await register();
      await request.post("/api/sessions/forgot").send({ email: account.email }).expect(200);
      await waitForEmails(2);
      const resetToken = sent[1].text.match(/restablecer\?token=([A-Za-z0-9_-]+)/)[1];
      await request.post("/api/sessions/reset").send({ token: resetToken, newPassword: randomPassword() }).expect(200);
      expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(true);
      expect(await EmailVerification.countDocuments({ user: account.user._id })).to.equal(0);
    });
  });

  describe("Reenviar el link", () => {
    const resend = (agent = request) => agent.post("/api/sessions/verify/resend");

    it("pide sesión", async () => {
      await resend().expect(401);
    });

    it("envía un link nuevo y el anterior deja de servir", async () => {
      const account = await register();
      const res = await resend(account.agent).expect(200);
      expect(res.body.message).to.include(account.email);
      expect(sent).to.have.length(2);
      const fresh = tokenFrom(sent[1]);
      expect(fresh).to.not.equal(account.token);
      await verify(account.token).expect(400);
      await verify(fresh).expect(200);
    });

    it("con el email ya confirmado no envía nada", async () => {
      const { agent } = await loginAs();
      const res = await resend(agent).expect(200);
      expect(res.body.message).to.include("ya está confirmado");
      expect(sent).to.have.length(0);
    });

    it("frena después de 3 reenvíos por hora", async () => {
      const account = await register();
      for (let i = 0; i < 3; i += 1) await resend(account.agent).expect(200);
      const blocked = await resend(account.agent).expect(429);
      expect(blocked.headers["retry-after"]).to.match(/^\d+$/);
      expect(sent).to.have.length(4);
    });
  });

  it("la ayuda explica por qué hay que confirmar el email", async () => {
    const page = await request.get("/ayuda").expect(200);
    expect(page.text).to.include('id="confirmar-email"').and.include(`${VERIFY_HOURS} horas`);
  });

  it("cambiar los datos en Mi perfil no confirma el email", async () => {
    const account = await register();
    await account.agent.put("/api/sessions/profile").send({ first_name: "Ana", last_name: "Pérez", emailVerified: true }).expect(200);
    expect((await User.findById(account.user._id).lean()).emailVerified).to.equal(false);
  });
});
