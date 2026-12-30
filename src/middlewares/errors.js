import { errorPage, logServerError } from "../utils/errorResponses.js";

const isApi = (req) => req.originalUrl.startsWith("/api/");

// Ninguna ruta respondió.
export const notFound = (req, res) => {
  if (isApi(req)) return res.status(404).json({ status: "error", message: "Ruta no encontrada" });
  return errorPage(res, 404, "La página que buscas no existe.", { title: "No encontrado" });
};

const UNEXPECTED = "Tuvimos un problema. Probá de nuevo en unos minutos";

// Errores del pedido que Express detecta antes de llegar a una ruta. Cualquier otro es una falla
// del servidor: su mensaje puede tener datos internos y nunca se muestra.
const REQUEST_ERRORS = {
  400: "No pudimos leer los datos enviados",
  413: "Los datos enviados son demasiado grandes",
  415: "El formato de los datos enviados no es compatible",
};

const describe = (error) => {
  if (error instanceof URIError) return { status: 400, message: "La dirección no es válida" };
  const status = error?.status ?? error?.statusCode;
  return REQUEST_ERRORS[status] ? { status, message: REQUEST_ERRORS[status] } : { status: 500, message: UNEXPECTED };
};

// Manejo común: recibe lo que ninguna ruta atajó. Express lo reconoce por sus cuatro parámetros.
export const handleErrors = (error, req, res, next) => {
  const { status, message } = describe(error);
  if (status >= 500) logServerError(req, error);
  // Con la respuesta a medio enviar no se puede cambiar nada: Express corta la conexión.
  if (res.headersSent) return next(error);

  // Un error nunca queda guardado, aunque la ruta ya hubiera pedido guardar la respuesta.
  res.removeHeader("ETag");
  res.set("Cache-Control", "no-store");
  if (isApi(req)) return res.status(status).json({ status: "error", message });

  const plainText = () => res.status(status).type("text/plain").send(message);
  if (req.originalUrl.startsWith("/image/")) return plainText();
  // La falla pudo llegar antes de contar el carrito y saber en qué página se está.
  res.locals.cartCount ??= 0;
  res.locals.currentPath ??= req.path;
  // Si la falla está en la propia página de error, queda el texto simple.
  return errorPage(res, status, message, {
    onRender: (failure, html) => {
      if (!failure) return res.send(html);
      logServerError(req, failure);
      return plainText();
    },
  });
};
