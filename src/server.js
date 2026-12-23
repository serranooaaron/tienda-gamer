import mongoose from "mongoose";
import dotenv from "dotenv";
import app from "./app.js";
import connectMongoDB from "./config/db.js";
import { expireStaleOrders } from "./services/payments.service.js";
import { retryBankNotices } from "./services/bank.service.js";
import { closeForgottenReceipts } from "./services/transfer.service.js";
import { sweepFavoriteAlerts } from "./services/favorites.service.js";
import { sweepLowStockAlerts } from "./services/lowStock.service.js";
import __dirname from "../dirname.js";

//inicializamos las variables de entorno
dotenv.config({ path: __dirname + "/.env", quiet: true });

if (!process.env.JWT_SECRET) {
  console.error("Falta JWT_SECRET en las variables de entorno");
  process.exit(1);
}

const PORT = process.env.PORT || 8081;

await connectMongoDB();

// Las órdenes que nadie pagó a tiempo vencen y devuelven el stock: al arrancar y cada 10 minutos.
// unref(): el temporizador no impide que el proceso termine en un apagado ordenado.
const expireOrders = () =>
  expireStaleOrders()
    .then((count) => count && console.log(`Órdenes vencidas: ${count}, stock devuelto`))
    .catch((error) => console.error(`No se pudieron vencer las órdenes: ${error.message}`));
// En la misma vuelta, los comprobantes de compras cerradas que quedaron sin plazo de borrado.
const closeReceipts = () =>
  closeForgottenReceipts()
    .then((count) => count && console.log(`Comprobantes con plazo de borrado puesto: ${count} compras`))
    .catch((error) => console.error(`No se pudo poner el plazo de los comprobantes: ${error.message}`));
const sweepOrders = () => expireOrders().then(closeReceipts);
sweepOrders();
setInterval(sweepOrders, 10 * 60 * 1000).unref();

// Avisos de favoritos (bajas de precio y vuelta del stock): cada 30 minutos, sin el arranque
// para que un reinicio no dispare emails apenas sube el servidor.
const sweepFavorites = () =>
  sweepFavoriteAlerts()
    .then((count) => count && console.log(`Avisos de favoritos enviados: ${count}`))
    .catch((error) => console.error(`No se pudieron revisar los favoritos: ${error.message}`));
setInterval(sweepFavorites, 30 * 60 * 1000).unref();

// Stock bajo: un email al administrador cuando un producto queda con 3 unidades o menos.
// Mismo ritmo que los favoritos y tampoco al arrancar.
const sweepLowStock = () =>
  sweepLowStockAlerts()
    .then((count) => count && console.log(`Avisos de stock bajo: ${count} productos`))
    .catch((error) => console.error(`No se pudo revisar el stock bajo: ${error.message}`));
setInterval(sweepLowStock, 30 * 60 * 1000).unref();

// Avisos de cambios bancarios que no salieron: se reintentan cada 5 minutos.
const retryNotices = () =>
  retryBankNotices()
    .then((count) => count && console.log(`Avisos de datos bancarios reenviados: ${count}`))
    .catch((error) => console.error(`No se pudieron reintentar los avisos de datos bancarios: ${error.message}`));
retryNotices();
setInterval(retryNotices, 5 * 60 * 1000).unref();

const server = app.listen(PORT, () => {
  console.log(`🚀 Servidor iniciado en http://localhost:${PORT}`);
});

// Apagado ordenado: en cada redeploy la plataforma manda SIGTERM. Se dejan terminar los pedidos
// en curso y se cierra la conexión a la base antes de salir.
const shutdown = () => {
  server.close(async () => {
    await mongoose.disconnect();
    process.exit(0);
  });
  server.closeIdleConnections();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
