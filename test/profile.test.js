import { expect } from "chai";
import supertest from "supertest";
import app from "../src/app.js";
import User from "../src/models/user.model.js";
import PasswordReset from "../src/models/passwordReset.model.js";
import { passwordChangeLimiter } from "../src/routes/sessions.route.js";
import { loginAs, randomPassword, request } from "./helpers.js";

// Una segunda sesión de la misma cuenta, como si fuera otro dispositivo.
const secondSession = async ({ email, password }) => {
  const agent = supertest.agent(app);
  await agent.post("/api/sessions/login").send({ email, password }).expect(200);
  return agent;
};

describe("Mi perfil", () => {
  afterEach(async () => {
    passwordChangeLimiter.clear();
    await PasswordReset.deleteMany({});
  });

  describe("GET /perfil", () => {
    it("sin sesión lleva al login y vuelve al perfil", async () => {
      const res = await request.get("/perfil").expect(302);
      expect(res.headers.location).to.equal("/login?next=%2Fperfil");
    });

    it("muestra nombre, apellido y email de la base, escapados", async () => {
      const { agent, user } = await loginAs();
      await User.updateOne({ _id: user._id }, { first_name: "<b>Ana</b>" });
      const res = await agent.get("/perfil").expect(200);
      expect(res.text).to.include('value="&lt;b&gt;Ana&lt;/b&gt;"').and.not.include("<b>Ana</b>");
      expect(res.text).to.include(user.email);
      expect(res.text).to.include('data-password-rules');
    });

    it("el menú de la cuenta enlaza a Mi perfil", async () => {
      const { agent } = await loginAs();
      const res = await agent.get("/").expect(200);
      expect(res.text).to.include('<a href="/perfil">Mi perfil</a>');
    });
  });

  describe("PUT /api/sessions/profile", () => {
    it("cambia nombre y apellido, y el menú los muestra enseguida en todas las sesiones", async () => {
      const account = await loginAs();
      const other = await secondSession(account);
      const res = await account.agent.put("/api/sessions/profile").send({ first_name: "  María   José ", last_name: " Gómez " }).expect(200);
      expect(res.body.payload).to.deep.equal({ first_name: "María José", last_name: "Gómez" });

      const stored = await User.findById(account.user._id).lean();
      expect(stored).to.include({ first_name: "María José", last_name: "Gómez" });
      const current = await other.get("/api/sessions/current").expect(200);
      expect(current.body.payload.name).to.equal("María José Gómez");
      const page = await other.get("/").expect(200);
      expect(page.text).to.include("<strong>María José Gómez</strong>");
    });

    it("rechaza nombres vacíos, largos o que no son texto", async () => {
      const { agent, user } = await loginAs();
      await agent.put("/api/sessions/profile").send({ first_name: "   ", last_name: "Gómez" }).expect(400);
      const long = await agent.put("/api/sessions/profile").send({ first_name: "a".repeat(51), last_name: "Gómez" }).expect(400);
      expect(long.body.message).to.include("50");
      await agent.put("/api/sessions/profile").send({ first_name: { $ne: null }, last_name: "Gómez" }).expect(400);
      await agent.put("/api/sessions/profile").send({ first_name: ["Ana"], last_name: "Gómez" }).expect(400);
      await agent.put("/api/sessions/profile").send({ first_name: "a".repeat(10_000), last_name: "Gómez" }).expect(400);
      const stored = await User.findById(user._id).lean();
      expect(stored.first_name).to.equal(user.first_name);
    });

    it("ignora email, rol y cualquier otro campo", async () => {
      const { agent, user } = await loginAs();
      await agent.put("/api/sessions/profile").send({ first_name: "Ana", last_name: "Pérez", email: "otro@example.com", role: "admin", sessionVersion: 99, cart: null }).expect(200);
      const stored = await User.findById(user._id).lean();
      expect(stored.email).to.equal(user.email);
      expect(stored.role).to.equal("user");
      expect(stored.sessionVersion).to.equal(0);
      expect(String(stored.cart)).to.equal(String(user.cart));
    });

    it("sin sesión responde 401", async () => {
      await request.put("/api/sessions/profile").send({ first_name: "Ana", last_name: "Pérez" }).expect(401);
    });
  });

  describe("PUT /api/sessions/password", () => {
    const change = (agent, currentPassword, newPassword) => agent.put("/api/sessions/password").send({ currentPassword, newPassword });

    it("cambia la contraseña, mantiene esta sesión y cierra las demás", async () => {
      const account = await loginAs();
      const other = await secondSession(account);
      const fresh = randomPassword();

      const res = await change(account.agent, account.password, fresh).expect(200);
      expect(res.headers["set-cookie"][0]).to.include("tiendaToken=").and.match(/HttpOnly/i);
      expect(res.body.message).to.include("otros dispositivos");

      await account.agent.get("/api/sessions/current").expect(200);
      await other.get("/api/sessions/current").expect(401);
      await request.post("/api/sessions/login").send({ email: account.email, password: account.password }).expect(401);
      await request.post("/api/sessions/login").send({ email: account.email, password: fresh }).expect(200);
      expect((await User.findById(account.user._id).lean()).sessionVersion).to.equal(1);
    });

    it("invalida un link pendiente de recuperar la contraseña", async () => {
      const account = await loginAs();
      await PasswordReset.create({ user: account.user._id, tokenHash: "a".repeat(64), expiresAt: new Date(Date.now() + 60_000) });
      await change(account.agent, account.password, randomPassword()).expect(200);
      expect(await PasswordReset.countDocuments({ user: account.user._id })).to.equal(0);
    });

    it("pide la contraseña actual correcta", async () => {
      const account = await loginAs();
      const res = await change(account.agent, "NoEs#La9Actual", randomPassword()).expect(400);
      expect(res.body.message).to.equal("La contraseña actual no es correcta");
      await request.post("/api/sessions/login").send({ email: account.email, password: account.password }).expect(200);
    });

    it("aplica la regla del registro y no acepta repetir la actual", async () => {
      const account = await loginAs();
      const weak = await change(account.agent, account.password, randomPassword().slice(0, 5)).expect(400);
      expect(weak.body.message).to.match(/10 caracteres/);
      const withName = await change(account.agent, account.password, `${account.first_name}#Segura2026x`).expect(400);
      expect(withName.body.message).to.match(/nombre/i);
      const same = await change(account.agent, account.password, account.password).expect(400);
      expect(same.body.message).to.include("distinta");
      expect((await User.findById(account.user._id).lean()).sessionVersion).to.equal(0);
    });

    it("rechaza datos faltantes o que no son texto", async () => {
      const account = await loginAs();
      await change(account.agent, "", randomPassword()).expect(400);
      await change(account.agent, account.password, "").expect(400);
      await change(account.agent, { $ne: null }, randomPassword()).expect(400);
      await change(account.agent, account.password, [randomPassword()]).expect(400);
    });

    it("frena después de 5 contraseñas actuales incorrectas, aunque después llegue la correcta", async () => {
      const account = await loginAs();
      for (let i = 0; i < 5; i += 1) await change(account.agent, `Mal#Clave${i}xyz`, randomPassword()).expect(400);
      const blocked = await change(account.agent, account.password, randomPassword()).expect(429);
      expect(blocked.headers["retry-after"]).to.match(/^\d+$/);
      expect((await User.findById(account.user._id).lean()).sessionVersion).to.equal(0);
    });

    it("sin sesión responde 401", async () => {
      await change(request, "Kq9#algo", randomPassword()).expect(401);
    });
  });
});
