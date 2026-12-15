// Tipo real y medidas de una imagen leyendo su encabezado, sin librerías: alcanza con los
// primeros bytes de PNG, JPEG y WebP. Lo que declara el navegador (o el sitio de donde se trae)
// no se usa: un archivo que no empieza como una imagen de estos tres tipos no es una imagen.

const isPng = (b) => b.length >= 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && b.toString("ascii", 12, 16) === "IHDR";
const isJpeg = (b) => b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isWebp = (b) => b.length >= 30 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP";

const pngSize = (b) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

// JPEG: recorre los segmentos hasta el marcador SOF, que tiene alto y ancho.
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const jpegSize = (b) => {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    if (SOF.has(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    const length = b.readUInt16BE(i + 2);
    if (length < 2) return null;
    i += 2 + length;
  }
  return null;
};

// WebP: tres variantes de encabezado (con pérdida, sin pérdida y extendido).
const webpSize = (b) => {
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  return null;
};

export const EXTENSIONS = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };

// { contentType, width, height } o null si no es PNG, JPEG ni WebP, o no se pueden leer las medidas.
export const imageInfo = (buffer) => {
  if (!Buffer.isBuffer(buffer)) return null;
  let contentType = null;
  let size = null;
  if (isPng(buffer)) { contentType = "image/png"; size = pngSize(buffer); }
  else if (isJpeg(buffer)) { contentType = "image/jpeg"; size = jpegSize(buffer); }
  else if (isWebp(buffer)) { contentType = "image/webp"; size = webpSize(buffer); }
  if (!contentType || !size || !size.width || !size.height) return null;
  return { contentType, ...size };
};
