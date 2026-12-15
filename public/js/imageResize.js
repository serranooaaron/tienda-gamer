import { IMAGE_RULES, sizeProblem } from "./imageRules.js";

// Achica una foto en el navegador antes de subirla: el lado más largo a 1200 px como máximo y
// en WebP (o JPG si el navegador no sabe generar WebP). Así una foto de celular de varios MB
// queda en unos 100 a 200 KB, que es lo que se guarda en la base.
export class ImageRuleError extends Error {}

const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
const kb = (bytes) => `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("es-AR")} KB`;
export const sizeLabel = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toLocaleString("es-AR", { maximumFractionDigits: 1 })} MB` : kb(bytes));

export const reduceImage = async (blob) => {
  if (!IMAGE_RULES.acceptedTypes.includes(blob.type)) {
    throw new ImageRuleError(`Formato no admitido: usá ${IMAGE_RULES.acceptedLabel}`);
  }
  if (blob.size > IMAGE_RULES.maxSourceBytes) {
    throw new ImageRuleError(`La imagen pesa ${sizeLabel(blob.size)}: puede pesar hasta ${sizeLabel(IMAGE_RULES.maxSourceBytes)} antes de achicarla`);
  }
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new ImageRuleError("No pudimos leer la imagen: puede estar dañada o no ser una foto");
  }
  const problem = sizeProblem(bitmap.width, bitmap.height);
  if (problem) {
    bitmap.close?.();
    throw new ImageRuleError(problem);
  }

  const scale = Math.min(1, IMAGE_RULES.targetSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d");
  const draw = (background) => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (background) {
      context.fillStyle = background;
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  };

  draw(null);
  let out = await toBlob(canvas, "image/webp", IMAGE_RULES.quality);
  if (!out || out.type !== "image/webp") {
    // Sin WebP: JPG, con fondo blanco donde la foto era transparente.
    draw("#ffffff");
    out = await toBlob(canvas, "image/jpeg", IMAGE_RULES.quality);
  }
  // Si quedó pesada (fotos con mucho detalle), una pasada más con menos calidad.
  if (out && out.size > IMAGE_RULES.maxStoredBytes) out = await toBlob(canvas, out.type, 0.7);
  bitmap.close?.();
  if (!out || out.size > IMAGE_RULES.maxStoredBytes) throw new ImageRuleError("No pudimos achicar la imagen lo suficiente: probá con otra");
  return { blob: out, width: canvas.width, height: canvas.height, originalSize: blob.size };
};
