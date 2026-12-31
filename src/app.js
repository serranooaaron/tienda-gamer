import express from "express";
import mongoose from "mongoose";
import cookieParser from "cookie-parser";
import productsRouter from "./routes/products.route.js";
import cartRouter from "./routes/carts.route.js";
import ordersRouter from "./routes/orders.route.js";
import sessionsRouter from "./routes/sessions.route.js";
import paymentsRouter from "./routes/payments.route.js";
import assistantRouter from "./routes/assistant.route.js";
import settingsRouter from "./routes/settings.route.js";
import productImagesRouter from "./routes/productImages.route.js";
import usersRouter from "./routes/users.route.js";
import couponsRouter from "./routes/coupons.route.js";
import favoritesRouter from "./routes/favorites.route.js";
import addressesRouter from "./routes/addresses.route.js";
import { engine } from "express-handlebars";
import viewsRouter from "./routes/views.route.js";
import { attachUser } from "./middlewares/auth.middleware.js";
import helpers from "./utils/handlebars.js";
import { handleErrors, notFound } from "./middlewares/errors.js";
import securityHeaders from "./middlewares/securityHeaders.js";
import __dirname from "../dirname.js";

// La app solo arma las rutas: conectar la base y abrir el puerto queda en server.js,
// así los tests pueden importarla sin levantar nada.
// Un objeto con operadores ($ne, $gt...) que llegue desde el cliente dentro de un filtro se toma como valor literal.
// Los operadores que pone el servidor a propósito van marcados con mongoose.trusted().
mongoose.set("sanitizeFilter", true);

const app = express();

app.disable("x-powered-by");
app.use(securityHeaders);
// Detrás del proxy de la plataforma (Render), req.ip sería siempre la IP del proxy:
// TRUST_PROXY indica cuántos saltos de proxy creer para leer la IP real del visitante.
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
// La importación de catálogo recibe hasta 200 productos: su propio límite, más alto que el
// del resto de la API. Va antes del parser general, que no vuelve a leer un cuerpo ya leído.
app.use("/api/products/import", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "100kb" }));
// Un pedido sin datos llega como un objeto vacío: cada ruta responde qué falta en lugar de fallar.
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
app.use(cookieParser());
app.use(express.static(__dirname + "/public"));
// Fotos de productos subidas desde el panel (guardadas en la base).
app.use("/image/subidas", productImagesRouter);
app.use(attachUser);

//handlebars config
app.engine("handlebars", engine({ helpers }));
app.set("view engine", "handlebars");
app.set("views", __dirname + "/src/views");

//endpoints
// Chequeo de salud para la plataforma de deploy: liviano y sin datos internos.
app.get("/api/health", (_req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "unavailable" });
});
app.use("/api/sessions", sessionsRouter);
app.use("/api/products", productsRouter);
app.use("/api/carts", cartRouter);
app.use("/api/orders", ordersRouter);
// Avisos de Mercado Pago: sin sesión, autenticados por la firma de cada aviso.
app.use("/api/payments", paymentsRouter);
// Asistente de compra: respuestas de la ayuda y búsqueda guiada de productos.
app.use("/api/assistant", assistantRouter);
// Ajustes de la tienda que cambia el administrador (por ahora, las cuotas sin interés).
app.use("/api/settings", settingsRouter);
app.use("/api/users", usersRouter);
// Cupones de descuento: el administrador los crea; el comprador los prueba en el checkout.
app.use("/api/coupons", couponsRouter);
// Favoritos de cada persona y sus avisos por email.
app.use("/api/favorites", favoritesRouter);
// Direcciones guardadas de la cuenta
app.use("/api/addresses", addressesRouter);
app.use("/", viewsRouter);

// Siempre al final: lo que ninguna ruta respondió y lo que falló en cualquiera de ellas.
app.use(notFound);
app.use(handleErrors);

export default app;
