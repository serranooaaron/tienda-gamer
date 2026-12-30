// Se carga antes que los tests (ver .mocharc.json): levanta MongoDB en memoria,
// así nunca se toca la base real, y deja cada test con la base vacía.
import crypto from "node:crypto";
import mongoose from "mongoose";
import { iniciarMongoEnMemoria } from "../scripts/mongo-memoria.js";
import Cart from "../src/models/cart.model.js";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import User from "../src/models/user.model.js";
import RevokedToken from "../src/models/revokedToken.model.js";
import Setting from "../src/models/setting.model.js";
import AuditLog from "../src/models/auditLog.model.js";
import ProductImage from "../src/models/productImage.model.js";
import Receipt from "../src/models/receipt.model.js";
import BankChange from "../src/models/bankChange.model.js";
import BankNotice from "../src/models/bankNotice.model.js";
import Favorite from "../src/models/favorite.model.js";
import Review from "../src/models/review.model.js";
import Coupon from "../src/models/coupon.model.js";
import CouponRedemption from "../src/models/couponRedemption.model.js";
import { bankPasswordLimiter, clearBankCache } from "../src/services/bank.service.js";
import { clearSettingsCache } from "../src/services/settings.service.js";
import { loginLimiter, registerLimiter } from "../src/utils/loginLimiter.js";

process.env.JWT_SECRET = crypto.randomBytes(32).toString("hex");

let mongod;

export const mochaHooks = {
  async beforeAll() {
    // También borra las bases que dejaron corridas interrumpidas.
    ({ mongod } = await iniciarMongoEnMemoria());
    await mongoose.connect(mongod.getUri("tienda-test"));
    // Espera los índices únicos: sin esto, los tests de duplicados podrían pasar de largo.
    await Promise.all([Product.init(), User.init(), Cart.init(), Order.init(), RevokedToken.init(), Setting.init(), AuditLog.init(), ProductImage.init(), Receipt.init(), BankChange.init(), BankNotice.init(), Favorite.init(), Review.init(), Coupon.init(), CouponRedemption.init()]);
  },
  async afterEach() {
    // Todos los tests llegan desde la misma IP: cada uno arranca sin intentos fallidos acumulados.
    loginLimiter.clear();
    registerLimiter.clear();
    await Promise.all([Product.deleteMany({}), User.deleteMany({}), Cart.deleteMany({}), Order.deleteMany({}), RevokedToken.deleteMany({}), Setting.deleteMany({}), AuditLog.deleteMany({}), ProductImage.deleteMany({}), Receipt.deleteMany({}), BankChange.deleteMany({}), BankNotice.deleteMany({}), Favorite.deleteMany({}), Review.deleteMany({}), Coupon.deleteMany({}), CouponRedemption.deleteMany({})]);
    // Los ajustes se guardan unos segundos en memoria: cada test arranca leyendo la base.
    clearSettingsCache();
    clearBankCache();
    bankPasswordLimiter.clear();
  },
  async afterAll() {
    await mongoose.disconnect();
    await mongod.stop();
  },
};
