import { expect } from "chai";
import { renderEmail } from "../src/utils/emailLayout.js";
import { orderPaidEmail, reviewInviteEmail, shippingEmail, withdrawalEmail } from "../src/utils/orderEmails.js";
import { verificationEmail } from "../src/utils/emailVerification.js";
import { resetEmail } from "../src/utils/passwordReset.js";
import { unusedPaymentBuyerEmail, unusedPaymentStaffEmail } from "../src/utils/unusedPaymentEmails.js";

const base = "https://tienda.example";
const user = { first_name: "Ana", last_name: "Gómez", email: "ana@example.com" };
const order = {
  _id: "6760a1b2c3d4e5f6a7b8c9d0",
  code: "TG-ABCDEF12",
  createdAt: new Date("2026-12-14T18:42:00Z"),
  items: [{ title: "Mouse G203", price: 20000, quantity: 2 }],
  total: 47900,
  payment: { id: "1325874490", method: "visa" },
  shipping: {
    method: "correo-domicilio", label: "Correo Argentino a domicilio", carrier: "correo-argentino", cost: 7900,
    contact: { name: "Ana Gómez", phone: "1155554444" },
    address: { street: "Av. Colón", number: "1234", city: "Córdoba", province: "cordoba", postalCode: "5000" },
    status: "despachado", trackingNumber: "AB123456789AR",
  },
};

const unused = { id: "1325874491", amount: 47900, method: "visa", reason: "compra-cancelada" };

// Todos los emails que manda la tienda, armados con datos de ejemplo.
const allEmails = () => ({
  verificacion: verificationEmail({ user, base, link: `${base}/verificar?token=abc` }),
  recuperacion: resetEmail({ user, base, link: `${base}/restablecer?token=abc` }),
  compra: orderPaidEmail({ order, user, base }),
  despacho: shippingEmail({ order, user, base }),
  retiro: shippingEmail({ order: { ...order, shipping: { ...order.shipping, method: "retiro-local", status: "listo-para-retirar" } }, user, base, pickup: { address: "Av. Siempre Viva 742", hours: "" } }),
  opinar: reviewInviteEmail({ order, items: [{ product: "6760a1b2c3d4e5f6a7b8c9d1", title: "Mouse G203" }], user, base }),
  opinarDeVarios: reviewInviteEmail({ order, items: [{ product: "6760a1b2c3d4e5f6a7b8c9d1", title: "Mouse G203" }, { product: "6760a1b2c3d4e5f6a7b8c9d2", title: "Teclado K120" }], user, base }),
  arrepentimiento: withdrawalEmail({ order, user, base, code: "ARR-123456", cancelled: false }),
  pagoParaDevolver: unusedPaymentBuyerEmail({ order, unused, user, base }),
  pagoParaReintegrar: unusedPaymentStaffEmail({ order, unused, user, base }),
});

describe("Formato de los emails", () => {
  it("todos los emails de la tienda salen con el formato, en HTML y en texto plano", () => {
    for (const [name, email] of Object.entries(allEmails())) {
      expect(email.subject, name).to.be.a("string").and.not.equal("");
      expect(email.html, name).to.match(/^<!DOCTYPE html>/).and.include("TIENDA").and.include('lang="es-AR"');
      // Preparado para el modo oscuro de los clientes que lo soportan.
      expect(email.html, name).to.include('name="color-scheme" content="light dark"').and.include("prefers-color-scheme:dark");
      expect(email.text, name).to.include("Hola, Ana:").and.not.include("<");
    }
  });

  it("no carga nada de afuera: sin imágenes, hojas de estilo ni scripts", () => {
    for (const [name, email] of Object.entries(allEmails())) {
      expect(email.html, name).to.not.match(/<img|<link|<script|src=|url\(/i);
    }
  });

  it("el texto plano trae los mismos datos que el HTML: detalle, total, número de operación y link", () => {
    const { html, text } = allEmails().compra;
    const plain = text.replace(/ /g, " ");
    expect(plain).to.include("2 × Mouse G203: $ 40.000").and.include("Envío (Correo Argentino a domicilio): $ 7.900").and.include("Total: $ 47.900");
    expect(plain).to.include("Pagaste con Visa · N.º de operación: 1325874490");
    expect(plain).to.include(`Ver mi compra: ${base}/orders/${order._id}`);
    expect(html).to.include("1325874490").and.include(`href="${base}/orders/${order._id}"`).and.include("Pago aprobado");
  });

  it("cada aviso lleva su dato clave destacado: seguimiento, dirección del local, número de trámite", () => {
    const emails = allEmails();
    expect(emails.despacho.text).to.include("Número de seguimiento: AB123456789AR");
    expect(emails.retiro.text).to.include("Dirección: Av. Siempre Viva 742");
    expect(emails.retiro.text).to.not.include("Horario:");
    expect(emails.arrepentimiento.text).to.include("Número de trámite: ARR-123456");
    expect(emails.verificacion.text).to.include(`Confirmar mi email: ${base}/verificar?token=abc`);
  });

  it("los datos del usuario van escapados en el HTML y tal cual en el texto", () => {
    const hostile = '<script>alert("x")</script>';
    const { html, text } = renderEmail({
      title: hostile,
      greeting: `Hola, ${hostile}:`,
      intro: [["Compra ", { strong: hostile }]],
      items: [{ label: hostile, value: "$ 1" }],
      facts: [{ label: "Dato", value: hostile }],
      body: [hostile],
      cta: { label: "Ver", url: `${base}/x?a="><script>` },
    });
    expect(html).to.not.include("<script>");
    expect(html).to.include("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).to.include('href="https://tienda.example/x?a=&quot;&gt;&lt;script&gt;"');
    expect(text).to.include(`Hola, ${hostile}:`);
  });

  it("sin link al sitio (APP_URL vacía) el email sale igual, sin botón", () => {
    const { html, text } = orderPaidEmail({ order, user, base: null });
    expect(html).to.include("¡Tu compra está confirmada!");
    expect(html).to.not.include("href=");
    expect(text).to.include("Tienda Gamer");
    expect(text).to.not.include("Ver mi compra");
  });

  it("una compra vieja sin envío ni número de operación no rompe el email", () => {
    const legacy = { ...order, shipping: null, payment: {} };
    const { text } = orderPaidEmail({ order: legacy, user, base });
    expect(text).to.include("Qué sigue: el envío se coordina después de la compra.");
    expect(text).to.not.include("N.º de operación");
  });

  it("el texto plano no deja líneas vacías repetidas", () => {
    for (const [name, email] of Object.entries(allEmails())) {
      expect(email.text, name).to.not.match(/\n\n\n/);
      expect(email.text, name).to.equal(email.text.trim());
    }
  });
});
