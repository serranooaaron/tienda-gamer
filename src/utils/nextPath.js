// A dónde se vuelve después de ingresar (?next=). Solo se aceptan páginas de este sitio: con un
// destino ajeno, un enlace a nuestro ingreso podría terminar en una copia que pide la contraseña.
//
// Mirar que empiece con una sola "/" no alcanza: el navegador toma "\" como "/" y saltea
// tabulaciones y saltos de línea, así que "/\sitio.com" lo lleva a "//sitio.com". Se rechazan esos
// caracteres (una dirección bien escrita los lleva codificados) y se resuelve la dirección con las
// mismas reglas que el navegador, para comprobar que se queda en el sitio.
const HERE = "http://este-sitio.invalid";
const UNSAFE = /[\\\u0000-\u001f\u007f]/;

export const safeNext = (value, fallback) => {
  if (typeof value !== "string" || !value.startsWith("/") || UNSAFE.test(value)) return fallback;
  // Se devuelve el texto recibido y no el normalizado: "/.//sitio.com" normalizado es "//sitio.com".
  return URL.canParse(value, HERE) && new URL(value, HERE).origin === HERE ? value : fallback;
};
