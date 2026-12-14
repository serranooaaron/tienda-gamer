// Escribe todos los emails de la tienda con datos de ejemplo, para ver cómo quedan sin
// mandarlos ni tocar la base: `npm run emails:preview` y abrir .emails/index.html.
// Cada email queda en dos archivos: el HTML que recibe el cliente de correo y el texto plano.
import fs from "node:fs";
import path from "node:path";
import __dirname from "../dirname.js";
import { orderPaidEmail, shippingEmail, withdrawalEmail } from "../src/utils/orderEmails.js";
import { verificationEmail } from "../src/utils/emailVerification.js";
import { resetEmail } from "../src/utils/passwordReset.js";
import { escapeHtml } from "../src/utils/mailer.js";

const outDir = path.resolve(process.argv[2] || path.join(__dirname, ".emails"));
const base = "https://tienda-gamer.example";
const user = { first_name: "Sofía", last_name: "Pereyra", email: "sofia@example.com" };
const createdAt = new Date("2026-12-14T18:42:00Z");

const order = {
  _id: "6760a1b2c3d4e5f6a7b8c9d0",
  code: "TG-7F3A91C2",
  createdAt,
  items: [
    { title: "Placa de video Sapphire Pulse RX 7700 XT 12 GB GDDR6", price: 1089000, quantity: 1 },
    { title: "Mouse Logitech G203 Lightsync", price: 79950, quantity: 2 },
  ],
  total: 1264800,
  payment: { id: "1325874490", method: "visa" },
  shipping: {
    method: "andreani-domicilio", label: "Andreani a domicilio", carrier: "andreani", cost: 15900,
    contact: { name: "Sofía Pereyra", phone: "1155554444" },
    address: { street: "Av. Corrientes", number: "1234", floor: "5 B", city: "CABA", province: "caba", postalCode: "C1043" },
    status: "preparando", trackingNumber: null,
  },
};
const pickupOrder = { ...order, shipping: { ...order.shipping, method: "retiro-local", label: "Retiro en el local", cost: 0, address: null, status: "listo-para-retirar" } };
const pickup = { address: "Av. Rivadavia 5000, Caballito, CABA", hours: "Lunes a viernes de 10 a 19, sábados de 10 a 14" };

const emails = {
  "verificacion": verificationEmail({ user, base, link: `${base}/verificar?token=ejemplo` }),
  "recuperar-contrasena": resetEmail({ user, base, link: `${base}/restablecer?token=ejemplo` }),
  "compra-confirmada": orderPaidEmail({ order, user, base }),
  "despachada": shippingEmail({ order: { ...order, shipping: { ...order.shipping, status: "despachado", trackingNumber: "360002812345678" } }, user, base }),
  "lista-para-retirar": shippingEmail({ order: pickupOrder, user, base, pickup }),
  "arrepentimiento-pagada": withdrawalEmail({ order, user, base, code: "ARR-58D21C", cancelled: false }),
  "arrepentimiento-pendiente": withdrawalEmail({ order, user, base, code: "ARR-58D21C", cancelled: true }),
};

fs.mkdirSync(outDir, { recursive: true });
for (const [name, email] of Object.entries(emails)) {
  fs.writeFileSync(path.join(outDir, `${name}.html`), email.html);
  fs.writeFileSync(path.join(outDir, `${name}.txt`), `Asunto: ${email.subject}\n\n${email.text}\n`);
}
const links = Object.entries(emails).map(([name, email]) =>
  `<li><a href="${name}.html">${escapeHtml(email.subject)}</a> · <a href="${name}.txt">texto plano</a></li>`).join("");
fs.writeFileSync(path.join(outDir, "index.html"), `<!DOCTYPE html><html lang="es-AR"><meta charset="utf-8"><title>Emails de la tienda</title><body style="font-family:system-ui;padding:24px"><h1>Emails de la tienda</h1><ul>${links}</ul></body></html>`);
console.log(`${Object.keys(emails).length} emails en ${outDir}`);
