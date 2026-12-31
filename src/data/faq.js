// Preguntas frecuentes de la tienda. Las cifras (plazos, intentos, duración de la sesión)
// salen de las mismas constantes que usa el sistema: si una regla cambia, la respuesta
// cambia con ella y nunca lo contradice. La usan la página /ayuda y el asistente de compra.
import { ORDER_TTL_MINUTES } from "../services/payments.service.js";
import { RESET_MINUTES } from "../utils/passwordReset.js";
import { LOGIN_MAX_ATTEMPTS, LOGIN_WINDOW_MINUTES } from "../utils/loginLimiter.js";
import { SESSION_HOURS } from "../utils/auth.js";
import { INTERESTS_DAYS } from "../utils/interests.js";
import { VERIFY_HOURS } from "../utils/emailVerification.js";
import { passwordChecks } from "../../public/js/passwordPolicy.js";
import { MAX_ADDRESSES } from "../services/addresses.service.js";
import { ALERT_GAP_HOURS, MAX_FAVORITES } from "../services/favorites.service.js";

const hours = (minutes) => `${minutes / 60} ${minutes / 60 === 1 ? "hora" : "horas"}`;

// Cada pregunta: id estable (para enlazar #id), pregunta, respuesta en párrafos y palabras clave
// que no están en el texto pero alguien podría buscar.
export const buildFaq = () => [
  {
    id: "compras",
    title: "Comprar",
    items: [
      {
        id: "como-comprar",
        q: "¿Cómo hago una compra?",
        a: [
          "Agrega productos al carrito desde su página, entra al carrito y toca \"Finalizar compra\". Revisa el resumen y toca \"Pagar con Mercado Pago\".",
          "Necesitas una cuenta: así tu carrito y tus compras quedan guardados.",
        ],
        keywords: "carrito agregar comprar pedido checkout",
      },
      {
        id: "stock-reservado",
        q: "¿Mis productos quedan reservados mientras pago?",
        a: [
          `Sí. Al confirmar la compra reservamos los productos por ${hours(ORDER_TTL_MINUTES)}. Si no se paga en ese plazo, la compra vence y los productos vuelven a estar disponibles para todos.`,
          "Si el pago queda \"en proceso\" (por ejemplo, en efectivo), la reserva espera a que Mercado Pago confirme el resultado.",
        ],
        keywords: "reserva vence vencida plazo tiempo stock",
      },
      {
        id: "sin-stock",
        q: "¿Qué pasa si un producto se queda sin stock?",
        a: [
          "No se puede comprar más de lo que hay: el carrito te avisa y el stock se descuenta en el momento de confirmar, así dos personas no pueden llevarse la última unidad.",
        ],
        keywords: "agotado ultima unidad disponible",
      },
      {
        id: "favoritos",
        q: "¿Cómo me entero si un producto baja de precio o vuelve a tener stock?",
        a: [
          `Toca el corazón del producto para guardarlo en tus favoritos (hasta ${MAX_FAVORITES}). Si baja de precio o vuelve a tener stock, te mandamos un email con las novedades, como mucho uno cada ${ALERT_GAP_HOURS} horas.`,
          "Los avisos se prenden y apagan producto por producto desde \"Mis favoritos\", en el menú de tu cuenta. Para recibirlos tienes que tener el email confirmado.",
        ],
        keywords: "favorito corazon guardar aviso alerta baja precio oferta stock lista deseos",
      },
      {
        id: "elegir-producto",
        q: "¿Cómo encuentro el producto que necesito?",
        a: [
          "En Productos, el buscador te sugiere productos, categorías y marcas mientras escribes, sin importar los acentos (\"raton\" encuentra \"Ratón\"). También puedes filtrar por categoría, marca, tipo y características de la ficha técnica (por ejemplo, conexión, socket o tipo de panel), y cada opción te muestra cuántos productos quedan. También puedes tocar la burbuja \"¿Te ayudo a elegir?\" y el asistente te guía paso a paso: categoría, presupuesto y marca.",
        ],
        keywords: "buscar buscador sugerencias acentos filtro ficha tecnica marca categoria recomendacion",
      },
      {
        id: "resenas",
        q: "¿Cómo dejo una reseña de un producto?",
        a: [
          "Cuando tu compra figura como entregada te mandamos un email con el acceso. También puedes entrar a \"Mis compras\", abre la compra y toca \"Dejar una reseña\" en el producto. Eliges de 1 a 5 estrellas y, si quieres, escribes un comentario. Solo opinan quienes compraron y recibieron el producto.",
          "Se publica con tu nombre y la inicial de tu apellido. Puedes editarla o borrarla cuando quieras. La tienda oculta las reseñas con insultos, datos personales o publicidad; una reseña oculta ya no se puede cambiar.",
        ],
        keywords: "opinion opinar puntaje estrellas calificar comentario valoracion compradores",
      },
    ],
  },
  {
    id: "pagos",
    title: "Pagos",
    items: [
      {
        id: "medios-de-pago",
        q: "¿Cómo se paga?",
        a: [
          "Con Mercado Pago: tarjeta de crédito o débito, dinero en cuenta o efectivo, según lo que ofrezca Mercado Pago al pagar. El precio siempre es el de la compra guardada.",
          "Esta tienda es una demostración y usa Mercado Pago en modo de prueba: no se cobra dinero real.",
        ],
        keywords: "mercado pago tarjeta credito debito efectivo cuotas",
      },
      {
        id: "cupones",
        q: "¿Cómo uso un cupón de descuento?",
        a: [
          "En la revisión de la compra, escribe el código en \"¿Tenés un cupón?\" y toca \"Aplicar\": el resumen muestra cuánto descuenta antes de confirmar. El descuento es sobre los productos, no sobre el envío.",
          "Cada cupón se usa una vez por cuenta y puede tener compra mínima, vigencia o cantidad de usos. Si la compra se cancela (por ejemplo, porque venció la reserva), lo puedes volver a usar.",
        ],
        keywords: "cupon codigo descuento promocion oferta",
      },
      {
        id: "pago-rechazado",
        q: "Me rechazaron el pago, ¿qué hago?",
        a: [
          "La compra sigue pendiente mientras dure la reserva: entra a Mis compras, abre la compra y toca \"Pagar con Mercado Pago\" para intentar con otro medio.",
        ],
        keywords: "rechazado error fallo reintentar",
      },
      {
        id: "estado-del-pago",
        q: "¿Cómo sé si mi pago se acreditó?",
        a: [
          "En Mis compras cada compra muestra su estado: pendiente de pago, pago en proceso, esperando confirmación (si pagaste por transferencia y mandaste el comprobante), pagada o cancelada. Mercado Pago nos avisa el resultado aunque cierres la página después de pagar; una transferencia la confirmamos cuando vemos la plata en la cuenta.",
        ],
        keywords: "acreditado confirmado estado mis compras",
      },
    ],
  },
  {
    id: "envios-garantia",
    title: "Envíos, garantía y devoluciones",
    items: [
      {
        id: "envios",
        q: "¿Hacen envíos?",
        a: [
          "Sí, a todo el país: con Correo Argentino a domicilio o a sucursal, con Andreani a domicilio, o retirás sin costo en el local.",
          "El costo depende de la provincia y lo ves en el checkout antes de pagar. Desde cierto monto de compra el envío es gratis: el checkout te dice cuánto falta.",
          "Como es una tienda de demostración, los envíos no se despachan de verdad.",
        ],
        keywords: "envio entrega domicilio retiro sucursal correo argentino andreani costo gratis",
      },
      {
        id: "seguimiento",
        q: "¿Cómo sigo mi envío?",
        a: [
          "Cuando despachamos la compra te llega un email con el número de seguimiento del transportista. También lo ves en el detalle de la compra, en \"Mis compras\", con un botón para copiarlo y el link al sitio del correo.",
          "Si elegiste retirar en el local, te avisamos por email cuando está lista, con la dirección y el horario.",
        ],
        keywords: "seguimiento tracking numero despacho correo andreani donde esta mi compra",
      },
      {
        id: "garantia",
        q: "¿Los productos tienen garantía?",
        a: ["Sí: la garantía de cada producto figura en su página, junto al precio (por ejemplo, \"Garantía de 12 meses\")."],
        keywords: "garantia falla roto",
      },
      {
        id: "arrepentimiento",
        q: "¿Me puedo arrepentir de una compra?",
        a: ["Sí: tenés 10 días corridos desde que recibís el producto o desde la compra, lo que ocurra después. Entrá al Botón de arrepentimiento (arriba de todo y en el pie de la página), elegí la compra y vas a ver el número de trámite. Si no estaba pagada se cancela en el acto; si estaba pagada, te devolvemos el pago por el mismo medio y te avisamos por email cuando esté hecho."],
        keywords: "arrepentimiento arrepentirme devolver cancelar revocar reintegro 10 dias",
      },
      {
        id: "cancelaciones",
        q: "¿Qué pasa si se cancela o se reintegra un pago?",
        a: ["La compra pasa a \"cancelada\" y los productos vuelven al stock. En el detalle de la compra se explica el motivo.", "Si Mercado Pago aprueba un pago cuando la compra ya estaba cancelada, o llega un segundo pago de la misma compra, te avisamos por email y te lo devolvemos por el mismo medio."],
        keywords: "devolucion reintegro reembolso cancelar duplicado doble dos veces",
      },
    ],
  },
  {
    id: "cuenta",
    title: "Cuenta y seguridad",
    items: [
      {
        id: "contrasena-olvidada",
        q: "Olvidé mi contraseña",
        a: [
          `En Ingresar toca "¿Olvidaste tu contraseña?" y escribe tu email: te enviamos un link para crear una nueva. El link sirve una sola vez y vence en ${RESET_MINUTES} minutos.`,
          "Al crear la contraseña nueva se cierran todas las sesiones abiertas de tu cuenta.",
        ],
        keywords: "recuperar olvide clave restablecer email link",
      },
      {
        id: "confirmar-email",
        q: "¿Por qué tengo que confirmar mi email?",
        a: [
          "Al crear la cuenta te enviamos un link: ábrelo y toca \"Confirmar mi email\". Hasta entonces puedes mirar productos y armar el carrito, pero no pagar. Así sabemos que la casilla es tuya y podemos escribirte sobre tus compras.",
          `El link vence en ${VERIFY_HOURS} horas. Si no te llegó o venció, toca "Reenviar email" en el aviso de arriba de la página.`,
        ],
        keywords: "confirmar verificar email correo link registro no llego pagar",
      },
      {
        id: "cambiar-datos",
        q: "¿Cómo cambio mi nombre o mi contraseña?",
        a: [
          "En el menú de tu cuenta entra a \"Mi perfil\". Para cambiar la contraseña te pedimos la actual; al cambiarla se cierran tus sesiones en otros dispositivos y esta sigue abierta.",
          "El email no se puede cambiar: identifica tu cuenta y tus compras.",
        ],
        keywords: "perfil nombre apellido cambiar contrasena clave datos cuenta",
      },
      {
        id: "direcciones",
        q: "¿Puedo guardar mis direcciones?",
        a: [
          `Sí, hasta ${MAX_ADDRESSES}. Al comprar con envío a domicilio marca "Guardar esta dirección para la próxima compra", o cárgalas en "Mi perfil".`,
          "La próxima vez el checkout te propone la principal y puedes elegir otra. Desde \"Mi perfil\" las cambias, eliges la principal o las borras.",
        ],
        keywords: "direccion domicilio guardar casa trabajo principal borrar perfil",
      },
      {
        id: "reglas-contrasena",
        q: "¿Qué tiene que tener la contraseña?",
        a: [`${passwordChecks("").map((rule, i) => (i ? rule.label[0].toLowerCase() + rule.label.slice(1) : rule.label)).join(", ")}.`],
        keywords: "clave requisitos segura mayuscula simbolo",
      },
      {
        id: "cuenta-bloqueada",
        q: "No puedo ingresar: dice que hay demasiados intentos",
        a: [
          `Después de ${LOGIN_MAX_ATTEMPTS} intentos fallidos con la misma cuenta hay que esperar ${LOGIN_WINDOW_MINUTES} minutos. Si no recuerdas la contraseña, recupérala con el link del email: al cambiarla puedes volver a ingresar enseguida.`,
        ],
        keywords: "bloqueado intentos esperar login",
      },
      {
        id: "tema",
        q: "¿Puedo usar la tienda en modo claro?",
        a: [
          "Sí: toca el botón de la luna (o del sol) arriba a la derecha. La primera vez se usa el tema de tu dispositivo, y después recordamos lo que elegiste en este navegador.",
        ],
        keywords: "claro oscuro tema noche luz brillo pantalla accesibilidad",
      },
      {
        id: "sesion",
        q: "¿Cuánto dura la sesión?",
        a: [`${SESSION_HOURS} horas. Al tocar "Cerrar sesión" la sesión deja de valer en ese momento, aunque alguien hubiera copiado la cookie.`],
        keywords: "sesion cerrar salir logout",
      },
      {
        id: "recomendaciones",
        q: "¿Qué guarda la sección \"Porque viste…\"?",
        a: [
          `Solo las categorías y marcas que miraste, en una cookie de la tienda que dura ${INTERESTS_DAYS} días: ningún dato personal. Puedes borrarla cuando quieras con "Olvidar lo que miré".`,
        ],
        keywords: "cookie privacidad datos recomendaciones porque viste",
      },
    ],
  },
];
