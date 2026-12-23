// Servidor para los tests de punta a punta (Playwright): la tienda real sobre una base MongoDB
// en memoria, sin tocar Atlas, Mercado Pago ni Brevo. Lo levanta playwright.config.js.
// - Mercado Pago se reemplaza por una página local que "paga" y vuelve a la tienda, y por una
//   consulta de pagos que responde aprobado con el monto de la preferencia.
// - Los emails no se envían: se guardan y se leen en /__e2e/emails.
// Estas rutas de prueba existen solo en este archivo: la app de producción (src/app.js) no las tiene.
import crypto from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import { iniciarMongoEnMemoria } from "./mongo-memoria.js";

const PORT = Number(process.env.E2E_PORT || 8099);
const BASE = `http://localhost:${PORT}`;

process.env.NODE_ENV = "e2e";
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString("hex");
process.env.APP_URL = BASE;
// Con un token cualquiera la tienda considera configurado el pago; nunca llega a Mercado Pago.
process.env.MP_ACCESS_TOKEN = "token-de-e2e";
delete process.env.BREVO_API_KEY;

const { mongod } = await iniciarMongoEnMemoria();
const { dbOptions } = await import("../src/config/dbOptions.js");
await mongoose.connect(mongod.getUri(), dbOptions());

const { seedProducts, seedUser } = await import("../src/data/seeders.js");
await seedProducts();
// Transferencia activa con una cuenta de ejemplo (dígitos verificadores válidos, no es real).
const { default: Setting } = await import("../src/models/setting.model.js");
await Setting.create({ key: "banco", bank: { enabled: true, holder: "Tienda Gamer SRL", bankName: "Banco de Prueba", cbu: "2850590940090418135201", alias: "tienda.gamer.demo", cuit: "30500010912" } });
// Administrador con la contraseña que generó playwright.config.js (nunca escrita en el código).
if (process.env.E2E_ADMIN_PASSWORD) {
  await seedUser({ email: "admin@e2e.test", password: process.env.E2E_ADMIN_PASSWORD, role: "admin", first_name: "Admin", last_name: "E2E" });
}

// Emails: se guardan en memoria en lugar de enviarse.
const { mailer } = await import("../src/utils/mailer.js");
const emails = [];
mailer.send = async (email) => {
  emails.push({ ...email, at: new Date().toISOString() });
  return { e2e: true };
};

// Mercado Pago de prueba: la preferencia apunta a una página local, y el pago vuelve aprobado
// por el total de la preferencia (el mismo control de monto que hace la tienda con el real).
const { mercadoPago } = await import("../src/services/mercadoPago.js");
const payments = new Map();
let paymentCounter = 900000000;
mercadoPago.createPreference = async (preference) => {
  paymentCounter += 1;
  const total = preference.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
  payments.set(String(paymentCounter), {
    id: paymentCounter,
    status: "approved",
    status_detail: "accredited",
    payment_method_id: "visa",
    external_reference: preference.external_reference,
    transaction_amount: total,
  });
  const back = encodeURIComponent(preference.back_urls.success);
  return { id: `pref-${paymentCounter}`, init_point: `${BASE}/__e2e/mercadopago?payment=${paymentCounter}&back=${back}` };
};
mercadoPago.getPayment = async (id) => {
  const payment = payments.get(String(id));
  if (!payment) throw Object.assign(new Error("Pago inexistente"), { status: 404 });
  return payment;
};

const { default: app } = await import("../src/app.js");
const root = express();

root.get("/__e2e/emails", (req, res) => {
  const to = String(req.query.to ?? "").toLowerCase();
  res.json(emails.filter((email) => !to || email.to.toLowerCase() === to));
});

// Página de pago de prueba: un botón que vuelve a la tienda con el id del pago, como Checkout Pro.
root.get("/__e2e/mercadopago", (req, res) => {
  const payment = payments.get(String(req.query.payment));
  const back = String(req.query.back ?? "");
  if (!payment || !back.startsWith(`${BASE}/`)) return res.status(400).send("Pago de prueba inválido");
  const href = `${back}?payment_id=${payment.id}&status=approved`;
  res.send(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Mercado Pago (prueba)</title></head>
<body><h1>Mercado Pago (prueba)</h1><p>Total: $ ${payment.transaction_amount}</p><a href="${href}">Pagar</a></body></html>`);
});

root.use(app);

const server = root.listen(PORT, () => console.log(`Servidor e2e en ${BASE}`));
let cerrando = false;
const shutdown = async () => {
  // Un segundo Ctrl+C no vuelve a cerrar lo que ya se está cerrando.
  if (cerrando) return;
  cerrando = true;
  server.close();
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
