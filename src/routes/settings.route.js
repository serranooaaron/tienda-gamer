import express from "express";
import { requireAdmin } from "../middlewares/auth.middleware.js";
import { SettingsInputError, getPaymentSettings, updatePaymentSettings } from "../services/settings.service.js";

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

export default settingsRouter;
