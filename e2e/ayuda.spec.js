// Página de ayuda: carga sin errores y un enlace directo abre la pregunta.
import { expect, test } from "@playwright/test";

test("la ayuda carga sin errores de JavaScript, con o sin enlace a una pregunta", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await page.goto("/ayuda");
  await expect(page.locator("[data-faq-item]").first()).toBeVisible();
  // Sin "#" en la dirección no se abre ninguna pregunta.
  await expect(page.locator("[data-faq-item][open]")).toHaveCount(0);

  await page.goto("/ayuda#stock-reservado");
  await expect(page.locator("#stock-reservado")).toHaveAttribute("open", "");

  expect(errors).toEqual([]);
});
