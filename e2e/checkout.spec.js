// Recorrido de compra completo, en un navegador real:
// registro → confirmar el email → producto → carrito → checkout con envío a domicilio →
// Mercado Pago (de prueba) → compra pagada → email de confirmación → "Mis compras" → la venta en
// el panel del administrador → despacho con número de seguimiento → email al comprador.
import crypto from "node:crypto";
import { expect, test } from "@playwright/test";

// Contraseña que cumple la regla de la tienda, distinta en cada corrida.
const ALPHABET = "ghjkmnpqrvwxyz2689";
const randomPassword = () => {
  let tail = "";
  for (const byte of crypto.randomBytes(16)) {
    const options = ALPHABET.replace(tail.at(-1) ?? "", "");
    tail += options[byte % options.length];
  }
  return `Kq9#${tail}`;
};

// Último email que recibió una dirección (el servidor de prueba los guarda en lugar de enviarlos).
const lastEmail = async (request, to, subject) => {
  let found;
  await expect.poll(async () => {
    const emails = await (await request.get(`/__e2e/emails?to=${encodeURIComponent(to)}`)).json();
    found = emails.reverse().find((email) => email.subject.includes(subject));
    return Boolean(found);
  }, { message: `email "${subject}" para ${to}` }).toBe(true);
  return found;
};

// Un producto publicado con stock, desde la API pública.
const productWithStock = async (request) => {
  const { payload } = await (await request.get("/api/products?limit=50")).json();
  const products = payload.docs ?? payload;
  const product = products.find((item) => item.stock > 1 && item.status !== false);
  expect(product, "producto con stock").toBeTruthy();
  return product;
};
const stockOf = async (request, id) => (await (await request.get(`/api/products/${id}`)).json()).payload.stock;

test("una persona nueva se registra, confirma el email, compra, paga y ve su compra; el administrador ve la venta", async ({ page, request }, testInfo) => {
  const email = `compra-${testInfo.project.name}-${Date.now()}@e2e.test`;
  const password = randomPassword();

  await test.step("registro", async () => {
    await page.goto("/register");
    await page.getByLabel("Nombre", { exact: true }).fill("Valentina");
    await page.getByLabel("Apellido", { exact: true }).fill("Ríos");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page).toHaveURL(/\/products/);
    // Sin confirmar el email puede mirar, pero el aviso le pide confirmarlo.
    await expect(page.locator("[data-verify-alert]")).toContainText(email);
  });

  await test.step("confirmar el email con el link", async () => {
    const message = await lastEmail(request, email, "Confirma tu email");
    const link = message.text.match(/https?:\/\/\S+\/verificar\?token=[\w-]+/)[0];
    await page.goto(link);
    await page.getByRole("button", { name: "Confirmar mi email" }).click();
    await expect(page.locator("[data-form-done]")).toContainText("Tu email quedó confirmado");
  });

  const product = await productWithStock(request);
  const stockBefore = product.stock;

  await test.step("agregar el producto al carrito", async () => {
    await page.goto(`/products/${product._id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(product.title);
    await page.getByRole("button", { name: "Agregar al carrito", exact: true }).click();
    await expect(page.locator("#cart-badge")).toHaveText("1");
  });

  await test.step("checkout y pago en Mercado Pago", async () => {
    await page.goto("/cart");
    await page.getByRole("link", { name: "Finalizar compra" }).click();
    await expect(page).toHaveURL(/\/checkout$/);
    await expect(page.locator("[data-verify-alert]")).toHaveCount(0);
    // Sin forma de entrega, el formulario lo pide junto al campo y no crea la compra.
    await page.getByRole("button", { name: "Pagar con Mercado Pago" }).click();
    await expect(page.locator("#err-method")).toHaveText("Elegí cómo querés recibir la compra");
    expect(await stockOf(request, product._id)).toBe(stockBefore);

    await page.getByLabel(/Correo Argentino a domicilio/).check();
    await page.getByLabel("Nombre de quien recibe").fill("Valentina Ríos");
    await page.getByLabel("Teléfono").fill("351 555-0000");
    await page.getByLabel("Provincia").selectOption("cordoba");
    await page.getByLabel("Localidad").fill("Córdoba");
    await page.getByLabel("Código postal").fill("5000");
    await page.getByLabel("Calle").fill("Av. Colón");
    await page.getByLabel("Altura").fill("1234");
    await page.getByLabel("Guardar esta dirección para la próxima compra").check();
    // El envío al interior suma su tarifa al total (o es gratis desde el monto configurado).
    await expect(page.locator("[data-shipping-cost]")).toHaveText(/13\.900|Gratis/);
    await page.getByRole("button", { name: "Pagar con Mercado Pago" }).click();
    // Página de Mercado Pago de prueba.
    await expect(page.getByRole("heading", { name: "Mercado Pago (prueba)" })).toBeVisible();
    await page.getByRole("link", { name: "Pagar" }).click();
  });

  let orderCode;
  await test.step("vuelta a la tienda: la compra quedó pagada", async () => {
    await expect(page).toHaveURL(/\/orders\/[a-f0-9]{24}\?pago=1$/);
    await expect(page.getByText("Mercado Pago aprobó el pago.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("¡Gracias por tu compra!");
    await expect(page.locator(".ship-steps [aria-current=step]")).toContainText("Despachada con Correo Argentino");
    await expect(page.locator(".ship-track")).toContainText("Av. Colón 1234, Córdoba (5000), Córdoba");
    await expect(page.locator(".badge", { hasText: "Pagada" }).first()).toBeVisible();
    orderCode = (await page.locator(".eyebrow").first().textContent()).match(/TG-[A-Z0-9]+/)[0];
    // El stock bajó una unidad y el carrito quedó vacío.
    expect(await stockOf(request, product._id)).toBe(stockBefore - 1);
    await expect(page.locator("#cart-badge")).toHaveText("0");
  });

  await test.step("email de compra confirmada", async () => {
    const message = await lastEmail(request, email, `Compra ${orderCode} confirmada`);
    expect(message.text).toContain(product.title);
    expect(message.text).toContain("Pagaste con Visa");
  });

  await test.step("Mis compras", async () => {
    await page.goto("/orders");
    const card = page.locator(".order-card", { hasText: orderCode });
    await expect(card).toContainText("Pagada");
  });

  await test.step("la dirección quedó en Mi perfil y se le pone un nombre", async () => {
    await page.goto("/perfil");
    const address = page.locator(".address", { hasText: "Av. Colón 1234" });
    await expect(address).toContainText("Principal");
    await address.getByRole("button", { name: /^Editar/ }).click();
    await page.getByLabel(/Nombre de la dirección/).fill("Casa");
    await page.getByRole("button", { name: "Guardar dirección" }).click();
    await expect(page.locator(".address strong")).toHaveText("Casa");
    await expect(page.locator("#addresses-title")).toBeInViewport();
  });

  await test.step("la compra siguiente usa la dirección guardada, sin escribirla", async () => {
    await page.goto(`/products/${product._id}`);
    await page.getByRole("button", { name: "Agregar al carrito", exact: true }).click();
    await expect(page.locator("#cart-badge")).toHaveText("1");
    await page.goto("/checkout");
    await page.getByLabel(/Correo Argentino a domicilio/).check();
    await expect(page.getByRole("radio", { name: /^Casa/ })).toBeChecked();
    await expect(page.getByLabel("Calle")).toBeHidden();
    await expect(page.locator("[data-shipping-cost]")).toHaveText(/13\.900|Gratis/);
    await page.getByRole("button", { name: "Pagar con Mercado Pago" }).click();
    await page.getByRole("link", { name: "Pagar" }).click();
    await expect(page.locator(".ship-track")).toContainText("Av. Colón 1234, Córdoba (5000), Córdoba");
  });

  await test.step("el administrador ve la venta en el panel", async () => {
    await page.context().clearCookies();
    await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill("admin@e2e.test");
    await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(/\/products/);
    await page.goto(`/admin/ventas?q=${orderCode}`);
    const row = page.locator(".sales-table tbody tr", { hasText: orderCode });
    await expect(row).toContainText("Valentina Ríos");
    await expect(row).toContainText("Pagada");
    await expect(row).toContainText("Visa");
    await expect(row).toContainText("Preparando");
  });

  await test.step("el administrador despacha la compra y el comprador recibe el seguimiento", async () => {
    await page.goto("/admin/envios");
    await page.getByRole("link", { name: orderCode }).click();
    await page.getByLabel("Número de seguimiento").fill("AB123456789AR");
    await page.getByRole("button", { name: "Marcar despachado" }).click();
    await expect(page.locator(".ship-track__number")).toHaveText("AB123456789AR");
    await expect(page.locator(".order-badges")).toContainText("En camino");
    const message = await lastEmail(request, email, `Despachamos tu compra ${orderCode}`);
    expect(message.text).toContain("AB123456789AR");
  });
});

test("sin confirmar el email no se puede pagar, y el carrito queda guardado", async ({ page, request }, testInfo) => {
  const email = `sin-confirmar-${testInfo.project.name}-${Date.now()}@e2e.test`;
  await page.goto("/register");
  await page.getByLabel("Nombre", { exact: true }).fill("Tomás");
  await page.getByLabel("Apellido", { exact: true }).fill("Prueba");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(randomPassword());
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(/\/products/);

  const product = await productWithStock(request);
  const stockBefore = product.stock;
  await page.goto(`/products/${product._id}`);
  await page.getByRole("button", { name: "Agregar al carrito", exact: true }).click();
  await expect(page.locator("#cart-badge")).toHaveText("1");

  await page.goto("/checkout");
  await expect(page.getByRole("button", { name: "Pagar con Mercado Pago" })).toHaveCount(0);
  await expect(page.locator(".cart__summary")).toContainText("Confirma tu email para pagar");
  // No se creó ninguna compra ni se reservó stock.
  expect(await stockOf(request, product._id)).toBe(stockBefore);
  await page.goto("/orders");
  await expect(page.getByText("Todavía no hiciste compras")).toBeVisible();
});
