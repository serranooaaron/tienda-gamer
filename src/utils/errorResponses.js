// Respuestas de error de toda la tienda: el detalle queda en el registro del servidor y quien
// visita ve un mensaje claro. Lo usan las rutas y el manejo común de middlewares/errors.js.

// La dirección va sin lo que sigue al "?": ahí viajan los links de confirmar el email y de
// recuperar la contraseña, que no tienen que quedar escritos en ningún registro.
export const logServerError = (req, error) =>
  console.error(`${req.method} ${req.originalUrl.split("?")[0]} falló:`, error);

// Falla inesperada en una ruta de la API.
export const serverError = (res, error, message) => {
  logServerError(res.req, error);
  return res.status(500).json({ status: "error", message });
};

// Página de error con el diseño de la tienda. "Volver a intentar" solo aparece donde sirve:
// en una falla del servidor y en una página que se puede volver a pedir sin repetir una acción.
// onRender, opcional, recibe el resultado en lugar de enviarlo.
export const errorPage = (res, code, message, { title = "Error", onRender } = {}) =>
  res.status(code).render("error", { title, code, message, canRetry: code >= 500 && res.req.method === "GET" }, onRender);
