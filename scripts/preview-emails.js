// Escribe todos los emails de la tienda con datos de ejemplo, para ver cómo quedan sin
// mandarlos ni tocar la base: `npm run emails:preview` y abrir .emails/index.html.
// Cada email queda en dos archivos: el HTML que recibe el cliente de correo y el texto plano.
import fs from "node:fs";
import path from "node:path";
import __dirname from "../dirname.js";
import { orderPaidEmail, refundEmail, reviewInviteEmail, shippingEmail, withdrawalEmail, withdrawalStaffEmail } from "../src/utils/orderEmails.js";
import { verificationEmail } from "../src/utils/emailVerification.js";
import { resetEmail } from "../src/utils/passwordReset.js";
import { escapeHtml } from "../src/utils/mailer.js";
import { transferInstructionsEmail, transferReceivedEmail, transferRejectedEmail, transferToReviewEmail } from "../src/utils/transferEmails.js";
import { bankChangeConfirmEmail, bankChangedEmail } from "../src/utils/bankEmails.js";
import { favoritesEmail } from "../src/utils/favoriteEmails.js";
import { unusedPaymentBuyerEmail, unusedPaymentStaffEmail } from "../src/utils/unusedPaymentEmails.js";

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
// Cuenta de ejemplo con dígitos verificadores válidos (no es de nadie en particular).
const bank = { holder: "Tienda Gamer SRL", bankName: "Banco de Prueba", cbu: "2850590940090418135201", alias: "tienda.gamer.demo", cuit: "30500010912" };
const transferOrder = {
  ...order,
  payment: { provider: "transferencia" },
  transfer: { bank, deadline: new Date("2026-12-16T18:42:00Z"), operationNumber: "84512377", receipts: [{}], duplicates: [], rejectReason: "El monto transferido es $ 1.200.000 y el total es $ 1.264.800" },
};
const paidByTransfer = { ...transferOrder, payment: { provider: "transferencia", id: "84512377", method: "transferencia" } };
const pickup = { address: "Av. Rivadavia 5000, Caballito, CABA", hours: "Lunes a viernes de 10 a 19, sábados de 10 a 14" };

const unused = { id: "1325874491", amount: 1264800, method: "visa", reason: "compra-cancelada" };

const withdrawn = { code: "ARR-58D21C", reason: "No entra en el gabinete que tengo." };

const emails = {
  "verificacion": verificationEmail({ user, base, link: `${base}/verificar?token=ejemplo` }),
  "recuperar-contrasena": resetEmail({ user, base, link: `${base}/restablecer?token=ejemplo` }),
  "compra-confirmada": orderPaidEmail({ order, user, base }),
  "despachada": shippingEmail({ order: { ...order, shipping: { ...order.shipping, status: "despachado", trackingNumber: "360002812345678" } }, user, base }),
  "lista-para-retirar": shippingEmail({ order: pickupOrder, user, base, pickup }),
  "opinar-uno": reviewInviteEmail({ order: { ...order, items: order.items.slice(0, 1) }, items: [{ ...order.items[0], product: "6760a1b2c3d4e5f6a7b8c9d1" }], user, base }),
  "opinar-varios": reviewInviteEmail({ order: pickupOrder, items: order.items.map((item, i) => ({ ...item, product: `6760a1b2c3d4e5f6a7b8c9d${i + 1}` })), user, base }),
  "arrepentimiento-pagada": withdrawalEmail({ order, user, base, code: "ARR-58D21C", cancelled: false }),
  "arrepentimiento-pendiente": withdrawalEmail({ order, user, base, code: "ARR-58D21C", cancelled: true }),
  "arrepentimiento-tienda": withdrawalStaffEmail({ order: { ...paidByTransfer, withdrawal: withdrawn }, user: { first_name: "Martín" }, base }),
  "arrepentimiento-tienda-revisar": withdrawalStaffEmail({ order: { ...transferOrder, withdrawal: withdrawn }, user: { first_name: "Martín" }, base, unconfirmed: true }),
  "arrepentimiento-devuelto": refundEmail({ order: { ...paidByTransfer, withdrawal: { ...withdrawn, refund: { credited: true, amount: order.total, reference: "90117745" } } }, user, base }),
  "arrepentimiento-sin-acreditar": refundEmail({ order: { ...transferOrder, withdrawal: { ...withdrawn, refund: { credited: false, amount: 0, reference: null } } }, user, base }),
  "pago-para-devolver": unusedPaymentBuyerEmail({ order, unused, user, base }),
  "pago-duplicado": unusedPaymentBuyerEmail({ order, unused: { ...unused, reason: "pago-duplicado" }, user, base }),
  "pago-para-reintegrar-tienda": unusedPaymentStaffEmail({ order, unused, user: { first_name: "Martín" }, base }),
  "transferencia-datos": transferInstructionsEmail({ order: transferOrder, user, base }),
  "transferencia-recibida": transferReceivedEmail({ order: transferOrder, user, base }),
  "transferencia-para-revisar": transferToReviewEmail({ order: transferOrder, user: { first_name: "Martín" }, base }),
  "transferencia-rechazada": transferRejectedEmail({ order: transferOrder, user, base }),
  "transferencia-confirmada": orderPaidEmail({ order: paidByTransfer, user, base }),
  "favoritos-uno": favoritesEmail({ user, base, changes: [{ productId: "1", title: "Mouse Logitech G203 Lightsync", price: 69990, previousPrice: 79950, backInStock: false }] }),
  "favoritos-varios": favoritesEmail({ user, base, changes: [
    { productId: "1", title: "Mouse Logitech G203 Lightsync", price: 69990, previousPrice: 79950, backInStock: false },
    { productId: "2", title: "Placa de video Sapphire Pulse RX 7700 XT 12 GB GDDR6", price: 1089000, previousPrice: null, backInStock: true },
  ] }),
  "compra-con-cupon": orderPaidEmail({ order: { ...order, discount: { code: "VERANO10", kind: "porcentaje", value: 10, amount: 116895 }, total: order.total - 116895 }, user, base }),
  "banco-confirmar": bankChangeConfirmEmail({ user: { first_name: "Admin" }, base, data: bank, minutes: 30, link: `${base}/admin/datos-bancarios/confirmar?token=ejemplo` }),
  "banco-aviso": bankChangedEmail({ user: { first_name: "Admin" }, base, actorEmail: "admin@tienda-gamer.example", before: { ...bank, cbu: "0170099220000067797370", holder: "Tienda Gamer SRL" }, after: bank, at: createdAt, ip: "190.0.0.1" }),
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
