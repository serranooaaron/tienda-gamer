import express from "express";
import { requireAdmin } from "../middlewares/auth.middleware.js";
import { BankError, confirmBankChange, getBankSettings, requestBankChange, setTransferEnabled } from "../services/bank.service.js";
import {
  SettingsInputError, getPaymentSettings, getShippingSettings, updatePaymentSettings, updateShippingSettings,
} from "../services/settings.service.js";

// Ajustes de la tienda, solo para el administrador.
const settingsRouter = express.Router();

settingsRouter.get("/payments", requireAdmin, async (_req, res) => {
  try {
    res.json({ status: "success", payload: await getPaymentSettings() });
  } catch {
    res.status(500).json({ status: "error", message: "No pudimos leer los ajustes de pago" });
  }
});

settingsRouter.put("/payments", requireAdmin, async (req, res) => {
  try {
    res.json({ status: "success", payload: await updatePaymentSettings(req.body) });
  } catch (error) {
    if (error instanceof SettingsInputError) return res.status(400).json({ status: "error", message: error.message });
    res.status(500).json({ status: "error", message: "No pudimos guardar los ajustes de pago" });
  }
});

settingsRouter.get("/shipping", requireAdmin, async (_req, res) => {
  try {
    res.json({ status: "success", payload: await getShippingSettings() });
  } catch {
    res.status(500).json({ status: "error", message: "No pudimos leer los ajustes de envío" });
  }
});

settingsRouter.put("/shipping", requireAdmin, async (req, res) => {
  try {
    res.json({ status: "success", payload: await updateShippingSettings(req.body) });
  } catch (error) {
    if (error instanceof SettingsInputError) return res.status(400).json({ status: "error", message: error.message });
    res.status(500).json({ status: "error", message: "No pudimos guardar los ajustes de envío" });
  }
});

const bankFailure = (res, error, fallback) => {
  if (error instanceof BankError) {
    return res.status(error.status).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
  }
  console.error(fallback, error);
  return res.status(500).json({ status: "error", message: fallback });
};

// Datos bancarios para la transferencia: solo el administrador general.
settingsRouter.get("/bank", requireAdmin, async (_req, res) => {
  try {
    res.json({ status: "success", payload: await getBankSettings() });
  } catch (error) {
    bankFailure(res, error, "No pudimos leer los datos bancarios");
  }
});

// Paso 1 del cambio: { account: { holder, bankName, cbu, alias, cuit }, password }.
// No cambia nada todavía: manda el link de confirmación al email del administrador.
settingsRouter.post("/bank/change", requireAdmin, async (req, res) => {
  try {
    const { email, minutes } = await requestBankChange({ actor: req.user, password: req.body?.password, account: req.body?.account, ip: req.ip });
    res.status(202).json({ status: "success", message: `Te mandamos un link a ${email} para confirmar el cambio (vence en ${minutes} minutos). Hasta entonces se sigue mostrando la cuenta anterior.` });
  } catch (error) {
    bankFailure(res, error, "No pudimos pedir el cambio de datos bancarios");
  }
});

// Paso 2: { token } del link del email. Solo lo confirma quien lo pidió.
settingsRouter.post("/bank/confirm", requireAdmin, async (req, res) => {
  try {
    const settings = await confirmBankChange({ actor: req.user, token: req.body?.token, ip: req.ip });
    // El mensaje dice lo que pasó de verdad con los avisos: los que fallaron se reintentan.
    const message = settings.notices.pending
      ? `Datos bancarios actualizados. No pudimos avisar a ${settings.notices.pending} administrador${settings.notices.pending === 1 ? "" : "es"} por email: lo reintentamos en unos minutos`
      : "Datos bancarios actualizados. Avisamos a los administradores por email.";
    res.json({ status: "success", message, payload: settings });
  } catch (error) {
    bankFailure(res, error, "No pudimos confirmar el cambio");
  }
});

// Ofrecer o no la transferencia en el checkout: { enabled }.
settingsRouter.put("/bank/enabled", requireAdmin, async (req, res) => {
  try {
    const settings = await setTransferEnabled({ actor: req.user, enabled: req.body?.enabled, ip: req.ip });
    res.json({ status: "success", message: settings.enabled ? "Transferencia activa en el checkout" : "Transferencia apagada: el checkout ofrece solo Mercado Pago", payload: settings });
  } catch (error) {
    bankFailure(res, error, "No pudimos cambiar la transferencia");
  }
});

export default settingsRouter;
