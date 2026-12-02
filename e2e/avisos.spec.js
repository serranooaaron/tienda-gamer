// Avisos de la tienda: cambiar el tema no muestra ninguno, y los demás no se apilan fuera de la pantalla.
import { expect, test } from "@playwright/test";

test("cambiar el tema varias veces no muestra avisos", async ({ page }) => {
  await page.goto("/");
  const html = page.locator("html");
  const toggle = page.locator("[data-theme-toggle]");
  for (let i = 0; i < 6; i += 1) {
    const before = await html.getAttribute("data-theme");
    await toggle.click();
    await expect(html).not.toHaveAttribute("data-theme", before ?? "");
  }
  // Se cuenta en el momento: una espera con reintentos daría tiempo a que un aviso se fuera solo.
  expect(await page.locator("#toasts > *").count()).toBe(0);
});

test("los avisos no se repiten y se ven tres como mucho", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const { toast } = await import("/js/app.js");
    for (let i = 0; i < 4; i += 1) toast("Producto agregado al carrito");
    for (let i = 1; i <= 5; i += 1) toast(`Aviso ${i}`);
  });
  const toasts = page.locator("#toasts > *");
  await expect(toasts).toHaveCount(3);
  // Quedan los más nuevos; el repetido se mostró una sola vez y ya dejó lugar.
  await expect(toasts).toHaveText(["Aviso 3", "Aviso 4", "Aviso 5"]);
});
