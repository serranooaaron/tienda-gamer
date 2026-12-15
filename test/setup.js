// Se carga antes que los tests (ver .mocharc.json): levanta MongoDB en memoria,
// así nunca se toca la base real, y deja cada test con la base vacía.
import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import Cart from "../src/models/cart.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import User from "../src/models/user.model.js";
import RevokedToken from "../src/models/revokedToken.model.js";
import Setting from "../src/models/setting.model.js";
import AuditLog from "../src/models/auditLog.model.js";
import Receipt from "../src/models/receipt.model.js";
import BankChange from "../src/models/bankChange.model.js";
import { bankPasswordLimiter, clearBankCache } from "../src/services/bank.service.js";
import { clearSettingsCache } from "../src/services/settings.service.js";
import { loginLimiter, registerLimiter } from "../src/utils/loginLimiter.js";

process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");
// Las imágenes que suben los tests van a una carpeta temporal que se borra al terminar.
process.env.UPLOAD_DIR = await mkdtemp(path.join(os.tmpdir(), "tienda-uploads-"));

let mongod;

export const mochaHooks = {
  async beforeAll() {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri("tienda-test"));
    // Espera los índices únicos: sin esto, los tests de duplicados podrían pasar de largo.
    await Promise.all([Product.init(), User.init(), Cart.init(), Order.init(), RevokedToken.init(), Setting.init(), AuditLog.init(), Receipt.init(), BankChange.init()]);
  },
  async afterEach() {
    // Todos los tests llegan desde la misma IP: cada uno arranca sin intentos fallidos acumulados.
    loginLimiter.clear();
    registerLimiter.clear();
    await Promise.all([Product.deleteMany({}), User.deleteMany({}), Cart.deleteMany({}), Order.deleteMany({}), RevokedToken.deleteMany({}), Setting.deleteMany({}), AuditLog.deleteMany({}), Receipt.deleteMany({}), BankChange.deleteMany({})]);
    // Los ajustes se guardan unos segundos en memoria: cada test arranca leyendo la base.
    clearSettingsCache();
    clearBankCache();
    bankPasswordLimiter.clear();
  },
  async afterAll() {
    await mongoose.disconnect();
    await mongod.stop();
    await rm(process.env.UPLOAD_DIR, { recursive: true, force: true });
  },
};
