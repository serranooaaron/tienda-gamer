import express from "express";
import { handleNotification } from "../services/payments.service.js";
import { isValidSignature } from "../utils/webhookSignature.js";

const paymentsRouter = express.Router();

// Avisos de Mercado Pago. Sin firma válida no se toca nada (401). Con firma válida se
// consulta el pago real y se aplica; si algo falla se responde 500 para que Mercado Pago
// reintente, y como los cambios son condicionales, reintentar no aplica nada dos veces.
paymentsRouter.post("/webhook", async (req, res) => {
  const dataId = typeof req.query["data.id"] === "string" ? req.query["data.id"] : "";
  const valid = isValidSignature({
    signature: req.get("x-signature"),
    requestId: req.get("x-request-id"),
    dataId,
    secret: process.env.MP_WEBHOOK_SECRET,
  });
  if (!valid) return res.status(401).json({ status: "error", message: "Firma inválida" });

  try {
    const type = typeof req.query.type === "string" ? req.query.type : req.body?.type;
    const result = await handleNotification({ type, paymentId: dataId });
    return res.status(200).json({ status: "success", result });
  } catch (error) {
    console.error(`Aviso de Mercado Pago no procesado (pago ${dataId}): ${error.message}`);
    return res.status(500).json({ status: "error", message: "No se pudo procesar el aviso" });
  }
});

export default paymentsRouter;
