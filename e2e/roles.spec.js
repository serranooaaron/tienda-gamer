// Roles: el administrador le da el rol de ventas a una cuenta desde "Usuarios y roles", y esa
// persona ve el panel de ventas y envíos, pero no el de productos.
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

const login = async (page, email, password) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/products/);
};

test("el administrador da el rol de ventas y esa persona ve ventas y envíos, no productos", async ({ page, request }, testInfo) => {
  const email = `ventas-${testInfo.project.name}-${Date.now()}@e2e.test`;
  const password = randomPassword();
  await request.post("/api/sessions/register", { data: { first_name: "Lucía", last_name: "Paz", email, password } });

  await test.step("el administrador busca la cuenta y le da el rol", async () => {
    await login(page, "admin@e2e.test", process.env.E2E_ADMIN_PASSWORD);
    await page.goto("/admin/usuarios");
    await page.getByLabel("Buscar por email").fill(email);
    await page.getByRole("button", { name: "Buscar" }).click();
    const row = page.locator("[data-user-row]", { hasText: email }).first();
    await expect(row).toContainText("Comprador");
    await row.getByRole("button", { name: "Dar rol de ventas" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Dar rol de ventas" }).click();
    await expect(page.locator("[data-user-row]", { hasText: email }).first()).toContainText("Ventas y despacho");
    await expect(page.locator("section", { has: page.locator("#users-history-title") })).toContainText(email);
  });

  await test.step("la persona entra al panel de ventas y no al de productos", async () => {
    await login(page, email, password);
    // Desde el menú de la cuenta, que está a la vista en escritorio y en celular.
    await page.locator(".user-menu summary").click();
    await page.locator(".user-menu").getByRole("link", { name: "Panel de ventas" }).click();
    await expect(page).toHaveURL(/\/admin\/ventas/);
    const nav = page.getByRole("navigation", { name: "Secciones del panel" });
    await expect(nav.getByRole("link")).toHaveText(["Ventas", "Envíos"]);
    await nav.getByRole("link", { name: "Envíos" }).click();
    await expect(page.getByRole("heading", { name: "Envíos", level: 1 })).toBeVisible();
    await expect(page.locator("[data-shipping-settings]")).toHaveCount(0);
    const response = await page.goto("/admin");
    expect(response.status()).toBe(403);
  });
});
