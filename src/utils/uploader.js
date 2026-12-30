// Recibe la foto de un producto que manda el panel (ya achicada en el navegador) en memoria,
// sin tocar el disco: el disco de Render se borra en cada deploy. La guarda productImages.service.
import multer from "multer";
import { IMAGE_RULES } from "../../public/js/imageRules.js";
import { serverError } from "./errorResponses.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_RULES.maxStoredBytes, files: 1, fields: 1, fieldSize: 2100, parts: 2 },
  fileFilter: (_req, file, cb) => {
    if (IMAGE_RULES.acceptedTypes.includes(file.mimetype)) return cb(null, true);
    const error = new Error(`Solo se aceptan imágenes ${IMAGE_RULES.acceptedLabel}`);
    error.status = 400;
    return cb(error);
  },
}).single("image");

const uploadErrorMessage = (error) => {
  if (error instanceof multer.MulterError) {
    return error.code === "LIMIT_FILE_SIZE" ? "La imagen achicada no puede superar 1 MB" : "Mandá una sola imagen en el campo \"image\"";
  }
  return error.status === 400 ? error.message : null;
};

// Middleware: deja en req.file.buffer la imagen y en req.body.sourceUrl el link de origen, si vino de uno.
export const receiveProductImage = (req, res, next) => {
  upload(req, res, (error) => {
    if (error) {
      const message = uploadErrorMessage(error);
      if (!message) return serverError(res, error, "No fue posible recibir la imagen");
      return res.status(400).json({ status: "error", message });
    }
    if (!req.file) return res.status(400).json({ status: "error", message: "Elige una imagen para subir" });
    return next();
  });
};
