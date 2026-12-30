// Comprobantes de transferencia: hasta 3 archivos de 2 MB por envío (JPG, PNG, WebP o PDF) y el
// número de operación. Se reciben en memoria y se guardan en la base (el disco de Render se
// borra en cada deploy). El tipo que declara el navegador se puede falsear: se confirma con los
// primeros bytes de cada archivo.
import multer from "multer";
import { RECEIPT_TYPES } from "../models/receipt.model.js";
import { serverError } from "./errorResponses.js";

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
export const MAX_RECEIPTS_PER_SUBMIT = 3;

const SIGNATURES = {
  "image/png": (b) => b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP",
  "application/pdf": (b) => b.length >= 5 && b.toString("ascii", 0, 5) === "%PDF-",
};

export const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" };

export const hasValidSignature = (file) => Boolean(SIGNATURES[file.mimetype]?.(file.buffer));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_RECEIPT_BYTES, files: MAX_RECEIPTS_PER_SUBMIT, fields: 1, fieldSize: 100, parts: MAX_RECEIPTS_PER_SUBMIT + 1 },
  fileFilter: (_req, file, cb) => {
    if (RECEIPT_TYPES.includes(file.mimetype)) return cb(null, true);
    const error = new Error("El comprobante tiene que ser una imagen JPG, PNG o WebP, o un PDF");
    error.status = 400;
    return cb(error);
  },
}).array("receipts", MAX_RECEIPTS_PER_SUBMIT);

const messageFor = (error) => {
  if (error instanceof multer.MulterError) {
    if (error.code === "LIMIT_FILE_SIZE") return "Cada comprobante puede pesar hasta 2 MB. Probá con una captura o un PDF más liviano";
    if (error.code === "LIMIT_FILE_COUNT" || error.code === "LIMIT_UNEXPECTED_FILE") return `Mandá hasta ${MAX_RECEIPTS_PER_SUBMIT} archivos en el campo de comprobantes`;
    return "Revisá el formulario: solo van los comprobantes y el número de operación";
  }
  return error.status === 400 ? error.message : null;
};

// Cargas en curso: una por cuenta y pocas en total. Cada una puede ocupar hasta 6 MB de memoria
// mientras se recibe, así que sin tope muchas en paralelo llenarían la del servidor.
export const MAX_UPLOADS_IN_PROGRESS = 8;
const uploading = new Set();
export const uploadsInProgress = () => uploading.size;

export const limitReceiptUploads = (req, res, next) => {
  const key = String(req.user.id);
  if (uploading.has(key)) {
    return res.status(429).json({ status: "error", message: "Ya estamos recibiendo un comprobante tuyo. Esperá a que termine", field: "receipts" });
  }
  if (uploading.size >= MAX_UPLOADS_IN_PROGRESS) {
    res.set("Retry-After", "10");
    return res.status(503).json({ status: "error", message: "Estamos recibiendo muchos comprobantes. Probá de nuevo en unos segundos", field: "receipts" });
  }
  uploading.add(key);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    uploading.delete(key);
  };
  res.on("finish", release);
  res.on("close", release);
  return next();
};

// Middleware: deja en req.files los comprobantes validados.
export const receiveReceipts = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      const message = messageFor(error);
      if (!message) return serverError(res, error, "No pudimos recibir el comprobante");
      return res.status(400).json({ status: "error", message, field: "receipts" });
    }
    const files = req.files ?? [];
    if (files.some((file) => !hasValidSignature(file))) {
      return res.status(400).json({ status: "error", message: "Uno de los archivos no es una imagen o un PDF válido", field: "receipts" });
    }
    req.receipts = files;
    return next();
  });
};
