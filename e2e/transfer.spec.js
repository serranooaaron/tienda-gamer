// Pago por transferencia, en un navegador real: el comprador elige transferencia, ve la cuenta,
// manda el comprobante; el administrador lo revisa y confirma; el comprador recibe la
// confirmación y la compra pasa a prepararse. El servidor e2e trae la transferencia activa con
// una cuenta de ejemplo.
import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

const ALPHABET = "ghjkmnpqrvwxyz2689";
const randomPassword = () => {
  let tail = "";
  for (const byte of crypto.randomBytes(16)) {
    const options = ALPHABET.replace(tail.at(-1) ?? "", "");
    tail += options[byte % options.length];
  }
  return `Kq9#${tail}`;
};

const lastEmail = async (request, to, subject) => {
  let found;
  await expect.poll(async () => {
    const emails = await (await request.get(`/__e2e/emails?to=${encodeURIComponent(to)}`)).json();
    found = emails.reverse().find((email) => email.subject.includes(subject));
    return Boolean(found);
  }, { message: `email "${subject}" para ${to}` }).toBe(true);
  return found;
};

// Un PNG mínimo: alcanza con la firma para que el servidor lo acepte como imagen.
const receipt = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("comprobante de prueba")]);

test("compra con transferencia: datos de la cuenta, comprobante y confirmación de la tienda", async ({ page, request }, testInfo) => {
  const email = `transfer-${testInfo.project.name}-${Date.now()}@e2e.test`;
  const password = randomPassword();

  await test.step("registro y email confirmado", async () => {
    await page.goto("/register");
    await page.getByLabel("Nombre", { exact: true }).fill("Tomás");
    await page.getByLabel("Apellido", { exact: true }).fill("Vera");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page).toHaveURL(/\/products/);
    const message = await lastEmail(request, email, "Confirma tu email");
    await page.goto(message.text.match(/https?:\/\/\S+\/verificar\?token=[\w-]+/)[0]);
    await page.getByRole("button", { name: "Confirmar mi email" }).click();
    await expect(page.locator("[data-form-done]")).toContainText("Tu email quedó confirmado");
  });

  await test.step("elige transferencia en el checkout", async () => {
    const { payload } = await (await request.get("/api/products?limit=50")).json();
    const product = (payload.docs ?? payload).find((item) => item.stock > 1 && item.status !== false);
    await page.goto(`/products/${product._id}`);
    await page.getByRole("button", { name: "Agregar al carrito", exact: true }).click();
    await expect(page.locator("#cart-badge")).toHaveText("1");
    await page.goto("/checkout");
    await page.getByLabel(/Retiro en el local/).check();
    await page.getByLabel("Nombre de quien recibe").fill("Tomás Vera");
    await page.getByLabel("Teléfono").fill("11 5555-0000");
    await page.getByLabel(/Transferencia bancaria/).check();
    await page.getByRole("button", { name: "Reservar y ver los datos para transferir" }).click();
  });

  let orderUrl;
  await test.step("ve la cuenta y manda el comprobante", async () => {
    await expect(page.getByRole("heading", { name: "Pago por transferencia" })).toBeVisible();
    await expect(page.locator(".transfer")).toContainText("2850590940090418135201");
    orderUrl = page.url().replace(/\?.*$/, "");
    const instructions = await lastEmail(request, email, "Datos para transferir");
    expect(instructions.text).toContain("2850590940090418135201");

    // Sin comprobante ni número, avisa junto al campo.
    await page.getByRole("button", { name: "Mandar el comprobante" }).click();
    await expect(page.locator("#err-receipts")).toHaveText("Subí el comprobante o escribí el número de operación");

    await page.getByLabel(/Comprobante \(JPG/).setInputFiles({ name: "comprobante.png", mimeType: "image/png", buffer: receipt });
    await page.getByLabel("Número de operación").fill("84512377");
    await page.getByRole("button", { name: "Mandar el comprobante" }).click();
    await expect(page.locator(".order-badges")).toContainText("Esperando confirmación");
    await expect(page.locator(".transfer__files")).toContainText("84512377");
  });

  await test.step("el administrador lo ve en la cola y confirma el pago", async () => {
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill("admin@e2e.test");
    await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(/\/products/);
    await page.goto("/admin/ventas");
    const item = page.locator(".transfer-queue__item", { hasText: "84512377" });
    await item.getByRole("link", { name: "Revisar" }).click();
    await expect(page).toHaveURL(orderUrl);
    await page.getByRole("button", { name: "Confirmar el pago" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sí, está acreditado" }).click();
    await expect(page.locator(".order-badges")).toContainText("Pagada");
    await expect(page.locator(".order-badges")).toContainText("Preparando");
  });

  await test.step("el comprador recibe la confirmación", async () => {
    const paid = await lastEmail(request, email, "confirmada");
    expect(paid.text).toContain("Confirmamos tu transferencia");
    expect(paid.text).toContain("N.º de operación: 84512377");
  });

  const loginAs = async (user, secret) => {
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill(user);
    await page.getByLabel("Contraseña", { exact: true }).fill(secret);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(/\/products/);
  };

  await test.step("la tienda la marca retirada y el comprador deja su reseña", async () => {
    await loginAs("admin@e2e.test", process.env.E2E_ADMIN_PASSWORD);
    await page.goto(orderUrl);
    await page.getByRole("button", { name: "Avisar que está lista para retirar" }).click();
    await page.getByRole("button", { name: "Marcar retirada" }).click();
    await expect(page.locator(".order-badges")).toContainText("Entregado");

    // El email de la entrega lleva a la reseña. Sin sesión, ingresa y vuelve al mismo lugar.
    const invite = await lastEmail(request, email, "¿Qué te pareció");
    const reviewPath = invite.text.match(/\/products\/[0-9a-f]{24}#resenas/)[0];
    await page.context().clearCookies();
    await page.goto(reviewPath);
    await page.getByRole("link", { name: "Ingresá para opinar" }).click();
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(new RegExp(`${reviewPath}$`));
    // La compra tiene el mismo acceso.
    await page.goto(orderUrl);
    await page.getByRole("link", { name: /Dejar una reseña/ }).click();
    await expect(page).toHaveURL(new RegExp(`${reviewPath}$`));
    const reviews = page.locator("#resenas");
    // Sin puntaje, avisa junto a las estrellas.
    await reviews.getByRole("button", { name: "Publicar la reseña" }).click();
    await expect(reviews.locator("#err-rating")).toHaveText("Elegí de 1 a 5 estrellas");
    await reviews.locator(".star-input__star").nth(3).click();
    await reviews.getByLabel(/Comentario/).fill("Llegó en perfecto estado");
    await reviews.getByRole("button", { name: "Publicar la reseña" }).click();
    await expect(page.getByText("¡Gracias por tu reseña!")).toBeVisible();
    const mine = reviews.locator(".review", { hasText: "Tu reseña" });
    await expect(mine).toContainText("Llegó en perfecto estado");
    await expect(mine).toContainText("Tomás V.");
    await expect(page.locator(".detail__info .rating")).toContainText("reseña");
  });

  await test.step("se arrepiente y la tienda registra la devolución", async () => {
    await loginAs(email, password);
    await page.goto("/arrepentimiento");
    await page.getByRole("button", { name: "Pedir el arrepentimiento" }).click();
    await expect(page.locator("[data-withdrawal-done]")).toContainText("con una transferencia a la cuenta de origen");

    await loginAs("admin@e2e.test", process.env.E2E_ADMIN_PASSWORD);
    await page.goto("/admin/ventas");
    const code = (await lastEmail(request, email, "Arrepentimiento de la compra")).subject.match(/TG-\w+/)[0];
    await page.locator(".refund-queue__item", { hasText: code }).getByRole("link", { name: "Resolver" }).click();
    await expect(page).toHaveURL(orderUrl);
    await page.getByLabel("Número de operación de la devolución").fill("90117745");
    await page.getByRole("button", { name: "Registrar la devolución" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Sí, ya la hice" }).click();
    await expect(page.locator(".order-badges")).toContainText("Cancelada");
    await expect(page.locator(".withdrawal-notice")).toContainText("90117745");
    const refunded = await lastEmail(request, email, "Devolvimos el pago");
    expect(refunded.text).toContain("90117745");
  });
});
