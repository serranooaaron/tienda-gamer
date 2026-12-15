// Foto de un producto desde el panel, en un navegador real: el navegador achica la imagen
// (1200 px, WebP), la sube a la base y queda elegida; la tienda la sirve desde /image/subidas.
import zlib from "node:zlib";
import { expect, test } from "@playwright/test";

// PNG válido de un color, generado acá (sin archivos en el repo): firma, IHDR, IDAT y IEND.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buffer) => {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
const solidPng = (width, height, [r, g, b]) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 2; // RGB
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

test("el administrador sube una foto grande y queda achicada en WebP, lista para el producto", async ({ page, request }, testInfo) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("admin@e2e.test");
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Ingresar" }).click();
  await expect(page).toHaveURL(/\/products/);

  await page.goto("/admin");
  await page.getByRole("button", { name: "+ Nuevo producto" }).click();
  await expect(page.getByText("Formato pedido:")).toBeVisible();

  // Una foto chica se rechaza con el motivo, sin subir nada.
  await page.locator("[data-image-upload]").setInputFiles({ name: "chica.png", mimeType: "image/png", buffer: solidPng(300, 200, [20, 20, 20]) });
  await expect(page.locator("[data-image-upload-status]")).toContainText("al menos 400 px");

  // Una grande queda en 1200 px de lado y en WebP. El color cambia por proyecto: así cada
  // corrida sube una foto distinta y no la encuentra ya subida.
  const color = testInfo.project.name === "celular" ? [45, 216, 129] : [20, 13, 79];
  await page.locator("[data-image-upload]").setInputFiles({ name: "grande.png", mimeType: "image/png", buffer: solidPng(2400, 1800, color) });
  await expect(page.locator("[data-image-upload-status]")).toContainText(/(Lista|Ya estaba subida): 1200 × 900 px/);
  const url = await page.locator("#f-thumbnail").inputValue();
  expect(url).toMatch(/^\/image\/subidas\/[a-f0-9]{24}\.(webp|jpg)$/);
  await expect(page.locator("#f-thumbnail-preview")).toHaveJSProperty("naturalWidth", 1200);

  const image = await request.get(url);
  expect(image.status()).toBe(200);
  expect(image.headers()["cache-control"]).toContain("immutable");
});
