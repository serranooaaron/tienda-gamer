// Tests de punta a punta con Playwright: el recorrido de compra completo en un navegador real,
// contra scripts/e2e-server.js (base en memoria, Mercado Pago y emails de prueba).
// Nunca corre contra Atlas ni contra producción.
import crypto from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

const PORT = 8099;

// Contraseña del administrador de prueba: generada en cada corrida y compartida con el servidor
// y con los tests por variable de entorno. Cumple la regla de contraseñas de la tienda.
process.env.E2E_ADMIN_PASSWORD ||= `Kq9#${crypto.randomBytes(12).toString("base64url").replace(/[^a-z]/gi, "")}xZ7`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  // Sin reintentos: si el test falla a veces, hay que arreglarlo, no esconderlo.
  retries: 0,
  // Un solo servidor y una sola base para todos: los tests no se pisan porque cada uno usa su cuenta.
  workers: 1,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "es-AR",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "escritorio", use: { ...devices["Desktop Chrome"] } },
    { name: "celular", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "node scripts/e2e-server.js",
    url: `http://localhost:${PORT}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: { E2E_PORT: String(PORT), E2E_ADMIN_PASSWORD: process.env.E2E_ADMIN_PASSWORD },
  },
});
