// Levanta la tienda con una base MongoDB en memoria: sirve para desarrollar y probar
// sin tocar la base real de Atlas. Los datos se borran al cerrar el proceso.
import crypto from "node:crypto";
import mongoose from "mongoose";
import { iniciarMongoEnMemoria } from "./mongo-memoria.js";
import { seedProducts, seedUser } from "../src/data/seeders.js";
import { dbOptions } from "../src/config/dbOptions.js";

// Cuentas de prueba: existen solo en la base en memoria, nunca en Atlas.
// La contraseña se genera en cada arranque y se muestra por consola.
const randomPassword = () => crypto.randomBytes(9).toString("base64url");

const DEV_ACCOUNTS = [
  { email: "admin@tienda.test", password: randomPassword(), role: "admin", first_name: "Admin", last_name: "Demo" },
  { email: "ventas@tienda.test", password: randomPassword(), role: "ventas", first_name: "Ventas", last_name: "Demo" },
  { email: "cliente@tienda.test", password: randomPassword(), role: "user", first_name: "Cliente", last_name: "Demo" }
];

const { mongod, borradas } = await iniciarMongoEnMemoria();
if (borradas) console.log(`🧹 Se borraron ${borradas} bases en memoria que habían quedado de corridas anteriores.`);
process.env.URI_MONGODB = mongod.getUri();
process.env.JWT_SECRET ||= crypto.randomBytes(32).toString("hex");
// Con la base en memoria los emails salen por consola: una prueba local nunca le escribe a
// nadie, aunque el .env tenga la clave de Brevo (dotenv no pisa una variable ya definida).
process.env.BREVO_API_KEY = "";

await mongoose.connect(process.env.URI_MONGODB, dbOptions());
await seedProducts();
// Transferencia activa con una cuenta de ejemplo (dígitos verificadores válidos, no es real),
// para probar el checkout y el panel sin pasar por el email de confirmación.
const { default: Setting } = await import("../src/models/setting.model.js");
await Setting.create({ key: "banco", bank: { enabled: true, holder: "Tienda Gamer SRL", bankName: "Banco de Prueba", cbu: "2850590940090418135201", alias: "tienda.gamer.demo", cuit: "30500010912" } });
for (const account of DEV_ACCOUNTS) await seedUser(account);
await mongoose.disconnect();

console.log("🧪 MongoDB en memoria listo. Cuentas de prueba:");
for (const { email, password, role } of DEV_ACCOUNTS) console.log(`   ${role.padEnd(6)}  ${email} / ${password}`);

await import("../src/server.js");

let cerrando = false;
const shutdown = async () => {
  // Un segundo Ctrl+C no vuelve a cerrar lo que ya se está cerrando.
  if (cerrando) return;
  cerrando = true;
  await mongoose.disconnect();
  await mongod.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
