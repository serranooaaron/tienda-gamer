// Reglas de las fotos de productos, compartidas por el panel (que achica la imagen antes de
// subirla) y el servidor (que vuelve a comprobar todo). Un solo lugar: no pueden quedar distintas.
export const IMAGE_RULES = {
  // Lo que se puede elegir, pegar o traer de un link.
  acceptedTypes: ["image/jpeg", "image/png", "image/webp"],
  acceptedLabel: "JPG, PNG o WebP",
  // Antes de achicarla: una foto de celular o de un sitio puede pesar varios MB.
  maxSourceBytes: 15 * 1024 * 1024,
  // El lado más corto: con menos, la foto se ve borrosa en el detalle del producto.
  minSide: 400,
  // El panel la deja en 1200 px como máximo y en WebP (o JPG si el navegador no sabe hacer WebP).
  targetSide: 1200,
  quality: 0.85,
  // Lo que acepta el servidor ya achicado.
  maxStoredBytes: 1024 * 1024,
  maxStoredSide: 1600,
};

// Mensaje si la foto no tiene el tamaño pedido, o null si está bien.
export const sizeProblem = (width, height) => {
  if (Math.min(width, height) < IMAGE_RULES.minSide) {
    return `La imagen mide ${width} × ${height} px: el lado más corto tiene que tener al menos ${IMAGE_RULES.minSide} px`;
  }
  return null;
};
