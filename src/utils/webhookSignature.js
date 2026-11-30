// Verifica que un aviso (webhook) venga de Mercado Pago.
// Mercado Pago firma "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" con HMAC-SHA256 y la
// clave secreta del panel de Webhooks, y manda el resultado en x-signature ("ts=...,v1=...").
// La comparación es en tiempo constante: no revela cuántos caracteres coinciden.
import crypto from "node:crypto";

const parseSignature = (header) => {
  const parts = Object.fromEntries(
    String(header ?? "")
      .split(",")
      .map((part) => part.split("=").map((value) => value.trim()))
      .filter(([key, value]) => key && value),
  );
  return { ts: parts.ts, v1: parts.v1 };
};

export const manifestFor = ({ dataId, requestId, ts }) => {
  // Los ids alfanuméricos se firman en minúsculas; las partes que no llegaron no se incluyen.
  const id = typeof dataId === "string" && /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  return `${id ? `id:${id};` : ""}${requestId ? `request-id:${requestId};` : ""}ts:${ts};`;
};

export const isValidSignature = ({ signature, requestId, dataId, secret }) => {
  if (!secret) return false;
  const { ts, v1 } = parseSignature(signature);
  if (!ts || !v1 || !/^[a-f0-9]{64}$/i.test(v1)) return false;
  const expected = crypto.createHmac("sha256", secret).update(manifestFor({ dataId, requestId, ts })).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(v1.toLowerCase(), "hex"));
};
