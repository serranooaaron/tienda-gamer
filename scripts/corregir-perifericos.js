// Corrige precios y nombres de los 9 periféricos del catálogo inicial en la base del .env
// (src/data/peripheralFixes.js). Sin argumentos solo muestra lo que haría; con --aplicar, escribe.
//   node scripts/corregir-perifericos.js
//   node scripts/corregir-perifericos.js --aplicar
import dotenv from "dotenv";
import mongoose from "mongoose";
import { fileURLToPath } from "node:url";
import { fixPeripherals } from "../src/data/peripheralFixes.js";
import { dbOptions } from "../src/config/dbOptions.js";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
if (!process.env.URI_MONGODB) {
  console.error("Falta URI_MONGODB en el .env.");
  process.exit(1);
}

const apply = process.argv.includes("--aplicar");
const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

try {
  await mongoose.connect(process.env.URI_MONGODB, dbOptions());
  console.log(`Base: ${mongoose.connection.name}${apply ? "" : " (prueba: no se escribe nada; usá --aplicar)"}`);
  for (const row of await fixPeripherals({ apply })) {
    console.log(`- ${row.code}: ${row.result}${row.title ? ` → ${row.title}, ${money.format(row.price)}` : ""}`);
  }
} catch (error) {
  console.error("No se pudo corregir:", error.message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
