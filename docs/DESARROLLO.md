# Desarrollo de Tienda Gamer

Qué tiene cada parte de la tienda, cómo funciona por dentro y por qué está hecha así. Lo más nuevo va primero.
Para instalar y ejecutar el proyecto, ver el [README](../readme.md).

## Mapa del proyecto

```
src/
  app.js                    Arma Express: cabeceras, rutas y vistas (sin abrir el puerto, para los tests)
  server.js                 Conecta la base, abre el puerto y apaga de forma ordenada
  models/                   Esquemas de Mongoose (producto, usuario, carrito, orden, token revocado, registro de cambios, foto de producto, comprobante, reseña, cambio bancario pendiente, aviso bancario pendiente)
  routes/                   API (/api/...) y vistas renderizadas en el servidor
  middlewares/              Sesión (rol, nombre y email leídos de la base), permisos, cabeceras de seguridad y manejo común de errores
  utils/roles.js            Roles (comprador, ventas y despacho, administrador general) y qué ve cada uno
  services/users.service.js   Usuarios y roles: dar o quitar el rol de ventas, con registro de cambios
  services/bank.service.js    Datos bancarios: cambio con contraseña y confirmación por email, aviso y registro
  services/transfer.service.js  Pago por transferencia: comprobante, confirmación, rechazo y cola del panel
  services/orders.service.js  Checkout: convierte el carrito en una orden, con su envío
  services/payments.service.js  Pago con Mercado Pago: preferencia, vuelta, avisos firmados y vencimiento de las compras
  services/unusedPayments.service.js  Pagos aprobados que ninguna compra usó: registro, avisos y lista para reintegrar
  services/withdrawal.service.js  Arrepentimiento: pedido del comprador, aviso a la tienda, lista por resolver y registro de la devolución
  services/shipping.service.js  Avance del envío desde el panel (despachado, listo para retirar, entregado)
  services/sales.service.js   Panel de ventas: resumen, lo más vendido y listado de compras
  services/favorites.service.js  Favoritos: guardar, quitar, avisos por producto y el barrido que manda los emails
  services/reviews.service.js  Reseñas: quién puede opinar, promedio del producto, lista por páginas y moderación
  services/addresses.service.js  Direcciones guardadas: agregar, cambiar, elegir la principal y borrar
  services/lowStock.service.js  Stock bajo: la lista del panel y el aviso por email al administrador
  services/search.service.js  Sugerencias del buscador: productos, categorías y marcas sin distinguir acentos
  services/coupons.service.js  Cupones de descuento: validar, reservar y devolver usos, y el panel del administrador
  utils/shipping.js         Formas de entrega, zonas por provincia, costo y validación de la dirección
  utils/emailLayout.js      Formato de todos los emails: HTML para clientes de correo y texto plano con los mismos datos
  utils/orderEmails.js      Emails de una compra: confirmada, despachada, lista para retirar, invitación a opinar, arrepentimiento y devolución del pago
  utils/money.js            Montos exactos con centavos para lo que se transfiere y se busca en la cuenta
  utils/nextPath.js         A dónde se vuelve después de ingresar: solo páginas propias
  utils/errorResponses.js   Respuestas de error de la API y las páginas, y su registro en el servidor
  utils/                    Validación de entradas, límite de intentos, formato de imágenes y descarga segura de links
  services/productImages.service.js  Fotos de productos guardadas en la base: guardar, listar, servir y borrar
  data/                     Catálogo de ejemplo y funciones de seed
  views/                    Plantillas Handlebars
public/
  js/                       JavaScript del navegador y módulos compartidos con el servidor
  css/styles.css            Estilos con tokens de color en :root
scripts/preview-emails.js   Escribe todos los emails con datos de ejemplo en .emails/ para verlos sin mandarlos
test/                       Tests de integración con Mocha, Chai y Supertest sobre MongoDB en memoria
e2e/                        Tests de punta a punta con Playwright (scripts/e2e-server.js)
scripts/mongo-memoria.js    MongoDB en memoria para dev:memory, tests y e2e, y limpieza de bases abandonadas
```

Un patrón que se repite: **los módulos que necesitan el servidor y el navegador viven en `public/js/`** y el servidor los importa desde ahí (`passwordPolicy.js`, `catalogSchema.js`). Así la regla que valida el servidor y la que guía al usuario en el formulario son el mismo código y no pueden quedar distintas. El servidor siempre vuelve a validar: lo del navegador es solo ayuda.

---

## Direcciones guardadas (31/12/2026)

### Qué se agregó

Cada cuenta puede guardar hasta 5 direcciones. Al comprar se elige una, sin volver a escribirla, y desde "Mi perfil" se agregan, se cambian y se borran.

| Pieza | Dónde | Qué hace |
|---|---|---|
| `addresses` | `src/models/user.model.js` | Lista de direcciones dentro del usuario, con `select: false` |
| Servicio | `src/services/addresses.service.js` | Agregar, cambiar, elegir la principal, borrar y guardar desde una compra |
| API | `src/routes/addresses.route.js` | `/api/addresses`, siempre sobre la cuenta de la sesión |
| `readSavedAddress(body)` | `src/utils/shipping.js` | Valida una dirección con las mismas reglas que el checkout |
| Campos | `partials/addressContact`, `addressPlace` y `addressStreet` | Los mismos campos en el checkout y en el perfil |
| `addressFields.js` | `public/js/` | Mensajes y errores por campo, compartidos por las dos páginas |
| `reloadWith(message, id)` | `public/js/app.js` | Recarga en una sección y muestra el aviso. También lo usan las reseñas |

### Cómo funciona

1. La primera dirección de la lista es la principal. Elegir otra la pasa adelante, y al borrar la principal queda la siguiente.
2. El checkout propone la principal. Sin direcciones guardadas, sigue proponiendo los datos de la última compra. La forma de entrega sale siempre de la última compra.
3. Al elegir una dirección, el navegador copia sus datos en los campos y los oculta. La compra los manda igual que si se hubieran escrito.
4. Con "Otra dirección" aparecen los campos y, si queda lugar, la casilla para guardarla. La casilla empieza sin marcar.
5. Si el servidor rechaza un dato de la dirección elegida, los campos vuelven a mostrarse con el error al lado.

### Por qué así

- **Dentro del usuario y no en otra colección:** son pocas, se leen juntas y no existen sin la cuenta.
- **La principal es una posición, no una marca:** así nunca hay dos principales ni ninguna.
- **El tope y el repetido van en la condición de la escritura:** dos pedidos a la vez no pasan de cinco ni guardan la misma dirección dos veces.
- **La compra recibe los datos y no el id de la dirección:** hay un solo camino de validación, y la orden guarda su propia copia. Cambiar o borrar una dirección no toca las compras hechas.
- **Guardar va después de crear la orden:** si falla, queda en el registro del servidor y la compra sigue.
- **Una dirección ajena responde 404,** igual que una que no existe.

### Límites conocidos

- Dos direcciones iguales escritas distinto ("Av. Colón" y "Avenida Colón") cuentan como dos.
- A sucursal no se ofrece guardar, porque falta la calle.
- No se comprueba que la dirección exista ni que el código postal sea de esa localidad.

### Tests

`test/addresses.test.js`: permisos, datos inválidos, tope y repetidos con pedidos simultáneos, principal, cuentas anteriores sin el campo, el checkout, guardar desde una compra y "Mi perfil". En `e2e/checkout.spec.js`, el comprador guarda la dirección en la primera compra, le pone un nombre y la usa en la segunda.

---

## Orden por puntaje e invitación a opinar (30/12/2026)

### Qué se agregó

El catálogo se puede ordenar por "Mejor puntuados". Y cuando una compra se marca entregada o retirada, quien la hizo recibe un email que lo lleva a dejar su reseña.

| Pieza | Dónde | Qué hace |
|---|---|---|
| `catalogSort(value)` | `src/utils/catalogFilters.js` | Los órdenes que aceptan `/products` y `GET /api/products`: `asc`, `desc` y `rating`. Cualquier otro valor se ignora |
| Índice del puntaje | `src/models/product.model.js` | `{ status, ratingAvg, ratingCount, _id }`, en el mismo orden que usa la consulta |
| `reviewableItems(order)` | `src/services/reviews.service.js` | Productos de una compra recibida que siguen a la venta, y si la persona ya opinó de cada uno |
| `reviewInviteEmail`, `sendReviewInviteEmail` | `src/utils/orderEmails.js` | El email y su envío |
| Aviso de la entrega | `src/services/shipping.service.js` | Al pasar a "entregado", manda la invitación |
| Ingreso desde la reseña | `partials/reviews.handlebars` | Sin sesión, "Ingresá para opinar" vuelve a la misma reseña después de ingresar |

### Cómo funciona

1. "Mejor puntuados" ordena por promedio, después por cantidad de reseñas y por último por `_id`. Los productos sin reseñas quedan al final. Si la lista elegida no tiene ninguna reseña, la página lo dice.
2. Al marcar una compra entregada, `sendReviewInviteEmail` busca los productos que la persona todavía puede opinar. Si no queda ninguno, no manda nada.
3. Con un producto, el botón del email lleva directo a su reseña. Con varios, lleva a la compra, que tiene el acceso de cada uno.
4. El email sale después de responder. Si falla, queda en el registro del servidor y la compra sigue entregada.

### Por qué así

- **El orden usa el promedio guardado en el producto:** no hace falta juntar las reseñas en cada visita al catálogo, y se resuelve con un índice.
- **Todos los órdenes desempatan por `_id`:** con precios o puntajes iguales, MongoDB no garantiza el mismo orden entre dos consultas, y un producto podía repetirse en una página y faltar en otra.
- **La invitación va atada al cambio de estado:** la compra pasa a "entregado" una sola vez, así que el email también. No hace falta guardar si ya se mandó.
- **La compra y el email usan la misma función** para saber de qué se puede opinar: el email nunca ofrece algo que la página después rechaza.

### Límites conocidos

- Un producto con una sola reseña de 5 queda antes que uno con treinta y 4,8. Con más reseñas conviene un promedio que pese la cantidad.
- La invitación sale en el momento de la entrega, no unos días después: la tienda no tiene tareas programadas para eso.
- Las compras que ya estaban entregadas no reciben el email.

### Tests

`test/reviews.test.js`: el orden en la página y en la API, empates, páginas sin repetidos, valores inválidos y listas sin reseñas; el email con uno y con varios productos, un solo envío, los casos en que no sale y la entrega cuando el email falla. `test/emailLayout.test.js` revisa el formato. En `e2e/transfer.spec.js`, el comprador llega desde el email sin sesión, ingresa y deja su reseña.

---

## Reseñas de compradores (30/12/2026)

### Qué se agregó

Quien compró un producto y ya lo recibió puede puntuarlo de 1 a 5 y dejar un comentario. El promedio se ve en las tarjetas del catálogo y en el detalle, donde también está la lista completa.

| Pieza | Dónde | Qué hace |
|---|---|---|
| `Review` | `src/models/review.model.js` | Producto, persona, puntaje, comentario (hasta 1000 caracteres) y si está oculta. Índice único por producto y persona |
| `ratingAvg`, `ratingCount` | `src/models/product.model.js` | Promedio y cantidad de reseñas visibles, guardados en el producto |
| Servicio | `src/services/reviews.service.js` | `reviewStatus`, `saveReview`, `deleteReview`, `setReviewHidden`, `listReviews`, `ratingBreakdown`, `refreshRating`, `removeReviewsOfProduct` |
| API | `src/routes/reviews.route.js` | `GET`, `PUT` y `DELETE /api/products/:pid/reviews`; `PATCH /api/products/:pid/reviews/:rid` para el administrador |
| Vistas | `partials/reviews.handlebars`, `partials/rating.handlebars` | La sección del detalle, y las estrellas con el número |
| Navegador | `public/js/reviews.js` | Publicar, editar, borrar y moderar |
| Compra | `orderDetail.handlebars` | "Dejar una reseña" o "Ver tu reseña" en cada producto recibido |

### Cómo funciona

1. `reviewStatus` busca las compras de la persona con ese producto. Vale una compra pagada, entregada y sin arrepentimiento (`wasReceived`). La página usa la misma función para mostrar el formulario o explicar por qué todavía no puede opinar.
2. `PUT` crea la reseña o reemplaza la anterior: hay una sola por persona y producto. Solo se leen `rating` y `comment`; el autor sale de la sesión.
3. Después de cada cambio, `refreshRating` calcula el promedio desde las reseñas visibles y lo guarda en el producto. Luego vuelve a calcularlo y, si otra reseña cambió en el medio, lo guarda de nuevo.
4. El administrador puede ocultar una reseña desde el detalle del producto. Deja de verse y de contar, y el cambio queda en el registro (`resena.ocultada`, `resena.restaurada`) con el texto que tenía.
5. Al borrar un producto se borran sus reseñas.

### Por qué así

- **Promedio guardado en el producto:** el catálogo muestra muchas tarjetas y no hace una consulta por cada una. Se recalcula entero en vez de sumar y restar, así un error no se arrastra. `pickProductFields` no incluye estos campos: ni el panel ni la importación pueden escribirlos.
- **Ocultar en vez de borrar:** se puede deshacer y queda registrado. Quien la escribió no puede editarla ni borrarla, porque si no la publicaría otra vez.
- **Nombre e inicial:** la reseña muestra "Ana P.". La API pública no devuelve el email ni el id de la cuenta.
- **Las cuentas de la tienda no opinan,** aunque hayan comprado.
- **Compras anteriores a los envíos:** no tienen forma de marcarse entregadas, así que alcanza con que estén pagadas.
- **`{{> reviews}}` va sin sangría** en `productDetail.handlebars`: Handlebars suma la sangría del parcial a cada renglón, también dentro del comentario que se edita.

### Hoja de estilos

`styles.css` tenía una media query de celular sin cerrar, y todo lo que seguía solo se aplicaba en pantallas de hasta 520 px: en computadora, las sugerencias del buscador y el stock bajo del panel se veían sin diseño. `test/styles.test.js` revisa ahora que cada bloque se cierre.

### Límites conocidos

- El catálogo no se ordena por puntaje.
- No se avisa por email que ya se puede opinar, ni al administrador que llegó una reseña.
- Si alguien se arrepiente de la compra después de opinar, su reseña queda: el producto lo recibió.

### Tests

`test/reviews.test.js` (24): quién puede opinar y quién no, una reseña por persona, envíos a la vez, datos inválidos y campos de más, páginas, moderación y su registro, borrado de productos, productos y compras anteriores, y las vistas con el texto escapado. `test/styles.test.js` (1). La prueba de punta a punta de la transferencia ahora sigue hasta marcar la compra retirada y dejar una reseña.

---

## Manejo común de errores (30/12/2026)

### Qué se agregó

Antes, lo que fallaba fuera de una ruta terminaba en la página genérica de Express, en inglés y sin el diseño de la tienda. Además, la mayoría de los errores 500 no dejaba ningún rastro en el registro del servidor.

| Pieza | Dónde | Qué hace |
|---|---|---|
| `handleErrors` | `src/middlewares/errors.js` | Recibe lo que ninguna ruta atajó: responde JSON en la API, la página de error en el resto y texto simple en las fotos |
| `notFound` | `src/middlewares/errors.js` | El 404 de siempre, ahora junto al resto de los errores |
| `serverError` | `src/utils/errorResponses.js` | Error 500 de una ruta de la API: anota la falla y responde el mensaje de esa ruta |
| `errorPage` | `src/utils/errorResponses.js` | Página de error, con "Volver a intentar" cuando sirve |
| Cuerpo vacío | `src/app.js` | Un pedido sin datos llega a las rutas como `{}` |

### Cómo funciona

1. Express manda a `handleErrors` cualquier error que una ruta no resolvió, también los de funciones `async`.
2. Los errores del pedido responden con su código: datos mal formados y direcciones rotas (400), datos demasiado grandes (413) y formatos que no se pueden leer (415). No se anotan, porque no son fallas de la tienda.
3. Todo lo demás es un 500 con un mensaje general. El detalle queda en el registro del servidor con el método y la dirección.
4. Las rutas que ya tenían su propio mensaje lo mantienen, pero ahora pasan por `serverError` o `pageFailure` (en `views.route.js`) y la falla queda anotada.

### Por qué así

- **El mensaje del error nunca se muestra:** puede traer datos internos, como la dirección de la base. Solo se reconocen los códigos de una lista corta; cualquier otro cuenta como falla del servidor.
- **La dirección se anota sin lo que sigue al `?`:** ahí viajan los links para confirmar el email y recuperar la contraseña.
- **`Cache-Control: no-store` en los errores que llegan a `handleErrors`:** una foto se guarda un año en el navegador, y una falla no puede quedar guardada con ella.
- **Si falla la propia página de error** se responde un texto simple, para no entrar en un círculo.
- **"Volver a intentar" es un enlace vacío**, que vuelve a pedir la misma dirección. Así no hace falta escribir en la página la dirección que mandó el visitante. Solo aparece en errores 500 de páginas que se pueden pedir de nuevo sin repetir una acción.
- **El cuerpo vacío se resuelve en un solo lugar:** en Express 5, `req.body` no existe si el pedido no trae datos. Ingresar, registrarse y cambiar el carrito respondían 500 en ese caso; ahora responden 400 y dicen qué falta.

### Límites conocidos

- Las fallas quedan en el registro de Render, que hay que ir a mirar: no se envía ningún aviso.
- Si la falla impide leer la sesión, la página de error se muestra como si la persona no hubiera ingresado.

### Tests

`test/errors.test.js` (11): datos mal formados, demasiado grandes y en formatos desconocidos, el límite más alto de la importación, direcciones rotas, pedidos sin datos, sesión que no se puede leer, página de error con y sin "Volver a intentar", registro de las fallas sin datos privados, foto que falla y página de error que falla.

---

## Devolución de compras con arrepentimiento (30/12/2026)

### Qué se agregó

Antes, el arrepentimiento de una compra pagada quedaba anotado en la compra y nada más: la tienda no recibía ningún aviso, una transferencia no se podía marcar como devuelta, la compra seguía sumando como venta y el stock no volvía.

| Pieza | Dónde | Qué hace |
|---|---|---|
| `requestWithdrawal` | `src/services/withdrawal.service.js` | Además de registrar el pedido, avisa por email a ventas y al administrador si puede haber plata para devolver |
| `awaitsRefund`, `pendingWithdrawals` | `src/services/withdrawal.service.js` | Qué compras tienen la devolución sin resolver, para el detalle y para la lista de Ventas |
| `registerRefund` | `src/services/withdrawal.service.js`, `POST /api/orders/:oid/arrepentimiento/devolucion` | Registra la transferencia de vuelta, o que la del comprador nunca se acreditó |
| `withdrawal.refund` | `src/models/order.model.js` | Cuándo se resolvió, el monto, el número de operación y quién lo registró |
| `withdrawalStaffEmail`, `refundEmail` | `src/utils/orderEmails.js` | El aviso a la tienda y el del pago devuelto al comprador |
| `SOLD` | `src/services/sales.service.js` | Qué cuenta como venta: pagada y sin arrepentimiento |

### Cómo funciona

1. El comprador pide el arrepentimiento. Si la compra estaba pagada, o se cancela con un comprobante que nadie había confirmado, ventas y el administrador reciben un email con el trámite, el monto, la forma de pago, el motivo y qué hacer.
2. La compra aparece en "Arrepentimientos por resolver", arriba en Ventas, y deja de sumar en ingresos, unidades y más vendidos. Debajo del resumen se ve cuánto falta devolver.
3. **Con transferencia:** la tienda transfiere a la cuenta de origen y registra el número desde la compra. En la misma operación la compra se cancela y se guarda la devolución; después vuelve el stock y se libera el cupón.
4. **Con el comprobante sin confirmar:** la compra ya se había cancelado y el stock ya había vuelto. Se registra la devolución, o "No se acreditó" si la plata nunca entró. El stock no se suma otra vez.
5. **Con Mercado Pago:** se devuelve desde la cuenta de Mercado Pago. El aviso firmado del reintegro cancela la compra y completa la devolución (`applyPayment` en `payments.service.js`).
6. En todos los casos el comprador recibe un email y ve el resultado en el detalle de su compra.

### Por qué así

- **La lista sale de los datos de la compra**, sin un estado nuevo. Por eso también aparecen los arrepentimientos pedidos antes de este cambio, sin migrar nada.
- **Una sola actualización condicional** guarda la devolución y cancela la compra (`cancelOrder` con `match` y `set`). Si dos personas la registran a la vez, una sola lo logra: el stock vuelve una vez y sale un solo email.
- **El stock vuelve al registrar la devolución**, no al pedirla: hasta ese momento los productos pueden estar en manos del comprador. Si ya se habían despachado, la pantalla pide esperar a tenerlos de vuelta.
- **Mercado Pago no tiene botón de devolución.** El reintegro se hace en su panel y la tienda reacciona al aviso, así el estado sale siempre de lo que informa Mercado Pago.
- **El comprador no ve quién registró la devolución:** la vista recibe `byEmail` solo para ventas y el administrador.
- **El motivo es texto del comprador:** sale escapado en el email y en la página.
- Cada registro queda en el registro de cambios (`pago.devuelto`, `pago.sin-acreditar`).

### Límites conocidos

- Un reintegro parcial de Mercado Pago no cierra el trámite: el pago sigue aprobado y la compra queda en la lista.
- Se devuelve el total de la compra. Los productos que vuelven y no se pueden vender se descuentan a mano desde Productos.
- La lista muestra las 50 compras más viejas; las demás se ven con el filtro "Con arrepentimiento".

### Tests

`test/refunds.test.js` (15): aviso a la tienda en cada caso y cuándo no se manda, motivo escapado, email que falla, devolución con stock y registro de cambios, dos registros a la vez, comprobante sin confirmar, permisos, datos inválidos, reintegro de Mercado Pago con y sin arrepentimiento, totales de ventas, lista y detalle, compra ya despachada y pedidos anteriores. `e2e/transfer.spec.js` recorre el arrepentimiento y la devolución después de la compra.

---

## Mongoose 9.13.6 y minimatch 11.0.13 (29/12/2026)

### Qué cambió

- `mongoose` pasó de 9.13.2 a 9.13.6, fijada en `package.json`. El driver `mongodb` sigue en 7.9.1.
- `minimatch`, dentro de `express-handlebars`, pasó de 11.0.9 a 11.0.13 en el bloque `overrides`. `glob` y `brace-expansion` no cambian.
- No cambia código de la tienda.

### Por qué

- **Mongoose:** aviso [GHSA-5cx5-32j5-vrmm](https://github.com/advisories/GHSA-5cx5-32j5-vrmm), corregido en 9.13.5. Si una app pasa un objeto del visitante como opciones de una consulta, una clave `__proto__` podía colar opciones, por ejemplo para devolver campos marcados `select: false`. La tienda arma esas opciones en el servidor (`limit`, `page`, `select` y `sort` en `products.route.js` y `views.route.js`), así que no estaba expuesta.
- **minimatch:** aviso [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w), corregido en 11.0.10. `express-handlebars` la usa con las rutas de las plantillas, no con texto de los visitantes.
- **Por qué estas versiones:** las dos tienen dos semanas o más publicadas. Mongoose 9.13.7 y 9.14 salieron hace menos de una semana.

### Límite conocido

`minimatch` 11.0.13 tiene otro aviso, [GHSA-p9q2-3w37-w9wr](https://github.com/advisories/GHSA-p9q2-3w37-w9wr): un patrón armado a propósito puede trabar el proceso. Se corrige en 11.0.25, publicada el 25/12/2026 y que además pide versiones más nuevas de `brace-expansion` y `@isaacs/nonrecursive-glob-match`. Para explotarlo hay que elegir el patrón, y acá los patrones son fijos. Hasta subir esa versión, `npm audit --omit=dev` lo muestra como moderado.

### Tests

- Suite completa sobre `mongodb-memory-server`: 536 tests en verde, incluidos los de inyección NoSQL con `sanitizeFilter`.
- Punta a punta con Playwright: 16 tests en escritorio y celular.

---

## Destino después de ingresar (29/12/2026)

### Qué cambió

Un enlace al ingreso con el destino escrito de cierta forma (`/login?next=/\sitio.com`) llevaba a otro sitio después de poner la contraseña. Ahora solo se vuelve a páginas propias; con cualquier otro destino se va a `/products`.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `safeNext` | `src/utils/nextPath.js` | Devuelve el destino si es una página de este sitio, o el de reemplazo |
| Ingreso y registro | `src/routes/views.route.js` | La usan para el formulario (`data-next`) y para redirigir a quien ya tiene la sesión iniciada |

### Cómo funciona

1. El destino tiene que ser un texto que empiece con `/`, sin barras invertidas ni caracteres de control.
2. Se resuelve con `URL`, que sigue las mismas reglas que el navegador, contra una dirección inventada. Si el origen cambió, el destino era de otro sitio.
3. Se devuelve el texto tal como llegó, con sus filtros y tildes.

### Por qué así

- **Mirar las primeras letras no alcanzaba:** antes se pedía que empezara con `/` y no con `//`. El navegador toma `\` como `/` y saltea tabulaciones y saltos de línea, así que `/\sitio.com` termina siendo `//sitio.com`, otro sitio.
- **Importa aunque no se robe nada en el momento:** el enlace empieza en nuestra dirección y la persona acaba de ingresar. Una copia de la página que diga "contraseña incorrecta" se la puede sacar.
- **Se rechaza en vez de corregir:** las páginas propias siempre llegan bien codificadas, así que un destino raro no es de un uso normal.

### Tests

`test/nextPath.test.js` (15): doce formas de apuntar a otro sitio, en el ingreso, en el registro y con la sesión iniciada; páginas propias con filtros y tildes; y destinos vacíos, repetidos o que no son texto.

---

## Varios pagos para una misma compra (29/12/2026)

### Qué cambió

- El vencimiento o el reintegro de un intento viejo ya no cancela una compra que se pagó con otro medio.
- Un intento cancelado deja la compra pendiente: se puede pagar con otro medio hasta que venza la reserva. Antes la cancelaba.
- Un pago que se aprueba cuando la compra ya estaba cancelada, o un segundo pago de la misma compra, queda registrado para reintegrar. Aparece en "Pagos para reintegrar" del panel de ventas y en el detalle de la compra, y sale un email a quien compró, a ventas y al administrador. Antes solo quedaba una línea en el log del servidor.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `applyPayment` | `src/services/payments.service.js` | Aplica a la compra lo que informa la API sobre un pago |
| `cancelOrder` | `src/services/payments.service.js` | Acepta condiciones extra (`match`), que van en la misma operación que el cambio de estado |
| `recordUnusedPayment` | `src/services/unusedPayments.service.js` | Registra un pago sin uso y manda los avisos |
| `settleUnusedPayment` | `src/services/unusedPayments.service.js` | Lo marca como reintegrado cuando Mercado Pago avisa |
| `refundQueue` | `src/services/unusedPayments.service.js` | La lista del panel: los más viejos primero |
| `unusedPayments` | `src/models/order.model.js` | Los pagos sin uso de cada compra: número, monto, medio, motivo y estado |
| Emails | `src/utils/unusedPaymentEmails.js` | Uno para quien compró y otro para la tienda |

### Cómo funciona

Una compra puede tener varios pagos: por ejemplo, un cupón de Rapipago que nunca se pagó y después una tarjeta. Cada aviso de Mercado Pago habla de un solo pago, así que siempre se compara su número con el del pago que la compra tiene guardado.

| Llega un pago… | Compra pendiente | Pagada con ese pago | Pagada con otro | Cancelada |
|---|---|---|---|---|
| aprobado | pasa a pagada | nada (aviso repetido) | se registra como duplicado | se registra para reintegrar |
| rechazado | sigue pendiente | nada | nada | nada |
| cancelado | sigue pendiente | se cancela | nada | nada |
| reintegrado o contracargo | se cancela | se cancela | nada | nada |

1. **Aprobado:** se intenta pasar la compra de pendiente a pagada con una actualización condicional. Si no cambió nada, se vuelve a leer la compra: si la pagó ese mismo pago, es un aviso repetido; si no, el pago se registra como sin uso.
2. **Registro:** la condición "este número no está en la lista" va en la misma operación que el alta. Un aviso repetido, o varios a la vez, dejan un registro y un solo juego de emails.
3. **Reintegro:** se hace desde la cuenta de Mercado Pago. Cuando llega el aviso de que el pago se devolvió, pasa a "reintegrado" y sale de la lista. No se toca el estado ni el stock de la compra.
4. **Intento fallido con otro en proceso:** el rechazo de una tarjeta no reemplaza los datos de un pago en efectivo que sigue en proceso, así la compra lo espera sus 3 días.

### Por qué así

- **La compra cancelada no se revive:** su stock volvió a la venta y otra persona pudo comprarlo. Devolver el pago es siempre correcto.
- **El reintegro no se dispara solo:** mover plata queda en manos de una persona, que lo ve en la cuenta de Mercado Pago.
- **Se vuelve a leer la compra después de intentar el cambio:** dos pagos aprobados a la vez leen los dos "pendiente". Decidir con la primera lectura perdería uno.
- **Índice parcial:** solo entran las compras con un pago por reintegrar, que son muy pocas.

### Límites conocidos

- La lista depende del aviso de Mercado Pago para saber que el pago se devolvió. Si el webhook no está configurado, el pago sigue en la lista.
- Un reintegro parcial no lo saca de la lista: Mercado Pago lo sigue informando como aprobado.
- Los pagos de este tipo anteriores a este cambio no se registraron: están en los logs o en la cuenta de Mercado Pago.

### Tests

`test/unusedPayments.test.js`: intentos viejos cancelados, reintegrados y con contracargo, el reintegro del pago correcto, un intento cancelado y otro medio, el vencimiento, un pago en proceso con un rechazo en el medio, compra cancelada, duplicado, dos aprobados a la vez, avisos repetidos, los emails y su falla, el reintegro, la vuelta del comprador, el panel, los permisos y las compras anteriores sin el campo.

---

## Aviso de stock bajo (23/12/2026)

### Qué cambió

- El panel de productos tiene una sección "Stock bajo" con los productos a la venta que tienen 3 unidades o menos, con cuántas personas los tienen en favoritos y un link que busca el producto en la tabla para editarlo.
- El administrador general recibe un email cuando un producto entra en stock bajo, con todos los productos nuevos juntos.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `LOW_STOCK` | `src/services/lowStock.service.js` | El umbral: 3, el mismo que muestra "Últimas unidades" en las tarjetas |
| `lowStockReport` | `src/services/lowStock.service.js` | La lista del panel: agotados primero y, con las mismas unidades, los más guardados en favoritos |
| `sweepLowStockAlerts` | `src/services/lowStock.service.js`, `src/server.js` | Cada 30 minutos (no al arrancar), avisa los productos que entraron en stock bajo |
| `lowStockAlerted` | `src/models/product.model.js` | Ya se avisó esta bajada |
| Email | `src/utils/lowStockEmails.js` | Hasta 15 productos con sus unidades y favoritos |
| Vista | `src/views/admin.handlebars` (`#stock-bajo`) | La sección del panel |

### Cómo funciona

1. **Reposición:** el barrido primero pone `lowStockAlerted: false` en los productos que ya tienen más de 3 unidades o que se pausaron, así una bajada futura se vuelve a avisar.
2. **Bajadas nuevas:** busca los productos a la venta con 3 unidades o menos que todavía no se avisaron y reserva cada uno con un `findOneAndUpdate` condicional. Dos barridos a la vez no avisan dos veces.
3. **Email:** sale a cada cuenta con rol de administrador general. Si no sale ninguno, se devuelve la reserva y el aviso queda para la vuelta siguiente.

### Por qué así

- **Una vez por bajada:** un producto que pasa de 3 a 2 y después a 0 no manda tres emails. La lista del panel siempre muestra el estado actual.
- **Barrido y no eventos:** el stock baja en las compras y en las ediciones, y sube con las cancelaciones y la reposición. El barrido compara el estado sin engancharse en cada lugar.
- **Los favoritos ordenan:** entre dos productos con las mismas unidades, conviene reponer primero el que más gente espera.
- **Umbral fijo:** es el mismo número que ve el comprador ("Últimas 3"). Si hiciera falta un umbral por producto, iría como campo del producto.

### Tests

`test/lowStock.test.js` (10): orden de la lista y productos pausados, la sección del panel (solo administrador general, escapado, vacía), un aviso por bajada y de nuevo tras reponer, varios en un email, email que falla, dos barridos a la vez, productos sin el campo nuevo y el escapado del email.

---

## Buscador con sugerencias (23/12/2026)

### Qué cambió

- Al escribir en el buscador del catálogo aparece una lista con hasta seis productos (foto, nombre, marca y precio, y "Sin stock" si no hay), las categorías y las marcas que coinciden, y al final "Buscar … en todo el catálogo".
- El buscador ya no distingue acentos: "microfono" encuentra "Micrófono" y "raton" encuentra "Ratón". Vale para las sugerencias y para la búsqueda del catálogo.
- En las sugerencias, las palabras pueden ir en cualquier orden: "logitech mouse" encuentra "Mouse Logitech G203".

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `accentInsensitiveRegex`, `foldAccents` | `src/utils/regex.js` | Patrón sin acentos (escapado) y texto sin acentos para comparar |
| `suggest` | `src/services/search.service.js` | Productos a la venta que tienen todas las palabras en el título, los más vistos primero; categorías y marcas |
| `GET /api/products/suggest?q=` | `src/routes/products.route.js` | Público, con `Cache-Control: public, max-age=60`. Va antes de `/:pid` |
| Combobox | `src/views/home.handlebars`, `public/js/searchSuggest.js` | Campo con `role="combobox"` y lista `role="listbox"` agrupada |

### Cómo funciona

1. Con dos letras o más, y después de 180 ms sin teclear, el navegador pide las sugerencias. Una consulta anterior que todavía no respondió se cancela (`AbortController`), y una respuesta que llega para un texto que ya cambió se descarta.
2. El servidor corta el texto a 60 caracteres, lo separa en hasta cinco palabras y arma un `$and` de patrones sin acentos sobre el título (y sobre la marca para las marcas). Cada patrón está escapado: solo agrega clases de caracteres, sin cuantificadores, así que no hay riesgo de ReDoS.
3. La lista se arma con `textContent`: un nombre de producto con HTML se muestra como texto.
4. **Teclado:** flecha abajo y arriba recorren las opciones (`aria-activedescendant`), Enter abre la elegida y Escape cierra la lista. Sin opción elegida, Enter busca como siempre. Un texto oculto anuncia cuántas sugerencias hay.
5. **Mouse y toque:** las opciones son links, así que se abren con el clic o el toque. Tocar fuera de la lista la cierra.

### Por qué así

- **Sin JavaScript sigue siendo el formulario de siempre:** el combobox se suma al campo que ya existía.
- **Por título y no por descripción:** en las sugerencias, una palabra suelta de la descripción traía productos que no tenían nada que ver. El catálogo sigue buscando en las dos.
- **Caché de un minuto:** la respuesta no depende de quién la pide, y el navegador no repite la consulta si se borra y se vuelve a escribir lo mismo.
- **Límite conocido:** la búsqueda con expresiones regulares no usa índice. Con el tamaño del catálogo responde en milisegundos; con miles de productos habría que pasar a un índice de texto o a Atlas Search.

### Celular

- En pantallas de hasta 420 px el precio va debajo del nombre, para que el título no se corte en medio de una palabra. En escritorio la lista mide al menos 420 px, aunque el campo sea más angosto.
- Cada opción mide al menos 44 px de alto.

### Tests

`test/search.test.js` (10): acentos y orden de las palabras, categorías y marcas, más vistos primero y como mucho seis, productos pausados, sin stock, textos cortos, operadores y patrones raros, la caché, el catálogo sin acentos, el escapado del patrón, el combobox en la página y los nombres con HTML.

---

## Cupones de descuento (23/12/2026)

### Qué cambió

- El administrador general crea cupones en `/admin/cupones`: un porcentaje (1 a 90 %) o un monto fijo, con compra mínima, fechas y tope de usos opcionales. Se activan y desactivan; no se editan.
- En la revisión de la compra hay un campo "¿Tenés un cupón?". Al aplicarlo, el resumen muestra la línea del cupón y el total con el descuento. El descuento aparece también en el detalle de la compra, en el email de compra confirmada y en lo que se cobra en Mercado Pago o se pide transferir.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `Coupon` | `src/models/coupon.model.js` | Código único, tipo, valor, compra mínima, vigencia, `maxUses`, `uses` y `active` |
| `CouponRedemption` | `src/models/couponRedemption.model.js` | Un uso: persona, cupón y compra. Índice único `{ coupon, user }` |
| `discount` | `src/models/order.model.js` | Copia del cupón en la orden (código, tipo, valor y monto descontado) |
| Servicio | `src/services/coupons.service.js` | `checkCoupon`, `redeemCoupon`, `releaseCouponOf`, `readCouponInput`, `createCoupon`, `setCouponActive`, `couponsPanel` |
| API | `src/routes/coupons.route.js` | `POST /api/coupons/check` (con sesión); `GET`, `POST` y `PATCH /api/coupons` (administrador general) |
| Checkout | `src/services/orders.service.js`, `public/js/checkout.js` | Reserva el uso al crear la orden y lo devuelve si la orden no se crea |
| Cancelación | `cancelOrder` en `src/services/payments.service.js` | Devuelve el uso cuando la compra se cancela por cualquier motivo |

### Cómo funciona

1. **Aplicar en el checkout:** `POST /api/coupons/check` calcula el descuento sobre el carrito guardado, con los precios de la base, y no reserva nada. El navegador solo lo muestra.
2. **Confirmar la compra:** `createOrderFromCart` reserva el stock y, al final, llama a `redeemCoupon`, que vuelve a validar todo (activo, fechas, tope, uso previo, mínimo) con el subtotal real:
   - crea el registro de uso: el índice único impide que la misma persona lo use dos veces, aunque mande dos compras a la vez;
   - suma el uso con un `updateOne` condicionado a `uses < maxUses`: dos personas al mismo tiempo no pasan el tope;
   - si algo de lo que sigue falla, se borra el registro y se resta el uso, junto con el stock y el carrito.
3. **El total:** `total = subtotal − descuento + envío`. El porcentaje se redondea a pesos enteros.
4. **Mercado Pago:** con cupón, los productos van en una sola línea ya descontada ("Compra TG-… (cupón …)") más la línea del envío. Mercado Pago no acepta líneas negativas, y repartir el descuento entre productos con cantidades podría no sumar exacto. El control de que el pago aprobado sea por el total de la orden sigue igual.
5. **Cancelar:** `cancelOrder` (vencimiento, pago rechazado o reintegrado, arrepentimiento) borra el registro de uso de esa compra y resta uno. Como borrar pasa una sola vez, dos cancelaciones a la vez no restan dos.

### Por qué así

- **Sobre los productos, no sobre el envío,** y el envío gratis se mide con los productos antes del cupón: lo que el comprador vio al elegir la entrega no cambia al aplicar el código.
- **Un monto fijo exige una compra mínima mayor que el descuento,** y el porcentaje llega hasta 90 %: una compra nunca queda en $ 0, que Mercado Pago no puede cobrar.
- **Los cupones no se editan:** cambiar las condiciones de uno ya usado haría que compras iguales tengan descuentos distintos. Se desactiva y se crea otro. La orden guarda su copia del cupón.
- **Registro de cambios:** crear, activar y desactivar quedan en `AuditLog` (`cupon.creado`, `cupon.activado`).

### Tests

`test/coupons.test.js` (19): el descuento en el checkout sin reservar, porcentaje y monto fijo, compra sin cupón, cada motivo de rechazo sin tocar carrito ni stock, operadores y tipos raros, una vez por persona con dos compras a la vez, tope con dos personas a la vez, devolución si la compra falla, si vence o con el arrepentimiento, lo que cobra Mercado Pago, el detalle y el email, permisos del panel, validación de cada campo, códigos repetidos, activar y desactivar, y los estados del panel.

---

## Favoritos con avisos de precio y stock (23/12/2026)

### Qué cambió

- Cada tarjeta de producto tiene un corazón arriba a la derecha de la foto, y el detalle un botón "Guardar en favoritos". Sin sesión, el corazón lleva al ingreso y vuelve a la misma página.
- "Mis favoritos" (`/favoritos`, en el menú de la cuenta) lista lo guardado con el precio actual, cuánto bajó desde que se guardó, si no hay stock o ya no está a la venta, y una casilla por producto para los avisos.
- Con los avisos prendidos, la tienda manda un email cuando un favorito baja de precio o vuelve a tener stock. En el detalle de un producto agotado se ofrece guardarlo justamente para eso.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| Modelo `Favorite` | `src/models/favorite.model.js` | Persona, producto, `notify`, `savedPrice` (precio al guardarlo, fijo) y la referencia de los avisos: `seenPrice` y `seenAvailable` |
| `favoritesNotifiedAt` | `src/models/user.model.js` | Último email de favoritos de la persona |
| Servicio | `src/services/favorites.service.js` | `addFavorite`, `removeFavorite`, `setNotify`, `listFavorites`, `favoriteIdsOf`, `removeFavoritesOfProduct` y `sweepFavoriteAlerts` |
| API | `src/routes/favorites.route.js` | `GET /api/favorites`, `POST`/`DELETE`/`PATCH /api/favorites/:pid`, todo con sesión |
| Email | `src/utils/favoriteEmails.js` | Un email por persona con todas las novedades (hasta diez productos) |
| Vistas | `partials/favoriteButton.handlebars`, `favorites.handlebars` | Corazón (variante de tarjeta y de detalle) y la página |
| Navegador | `public/js/app.js`, `public/js/favorites.js` | El corazón en cualquier página; avisos y quitar en "Mis favoritos" |
| Barrido | `src/server.js` | `sweepFavoriteAlerts` cada 30 minutos |

### Cómo funciona

1. **Guardar:** `addFavorite` solo acepta productos a la venta. Guarda el precio y si se puede comprar (a la venta y con stock) con un `updateOne` con `upsert` y `$setOnInsert`: guardar dos veces no cambia nada, y dos clics a la vez terminan en un solo documento por el índice único `{ user, product }`. El tope es de 100 por persona.
2. **Marcar los corazones:** el middleware común de las vistas carga los ids guardados (`favoriteIdsOf`, un `find` por el índice de `user`) y el helper `includes` decide `aria-pressed` en cada tarjeta.
3. **Avisos:** el barrido no se engancha en cada lugar que cambia un precio o un stock (edición, importación, compras, cancelaciones, vencimientos). Compara cada favorito con avisos con su producto, con una agregación (`$lookup` al producto) que devuelve solo los que cambiaron:
   - se puede comprar y bajó al menos un 1 % respecto de `seenPrice`, o volvió a estar disponible: hay que avisar;
   - dejó de estar disponible: solo se anota `seenAvailable: false`, para que la vuelta se avise.
4. **Un email por persona:** las novedades se agrupan por persona. Antes de mandar, se reserva el envío con un `updateOne` condicional sobre `favoritesNotifiedAt`: dos barridos a la vez no mandan dos emails. Si el email sale, la referencia pasa al precio actual; si falla, se devuelve `favoritesNotifiedAt` a como estaba y la novedad sale en la vuelta siguiente.
5. **Prender los avisos de nuevo** toma el producto como está en ese momento: no se avisa lo que cambió con los avisos apagados.

### Por qué así

- **Barrido y no eventos:** el precio y el stock cambian en muchos lugares. Un barrido que compara contra lo que la persona ya sabe cubre todos, también los que se agreguen después, y no puede avisar dos veces el mismo cambio.
- **La baja se mide contra el precio que vio:** una suba no mueve la referencia. Si un producto pasa de $ 1.000 a $ 1.500 y vuelve a $ 1.200, no hay aviso: no está más barato que cuando la persona lo miró.
- **Un email cada 12 horas como mucho**, con todo junto: un producto que cambia varias veces en el día no llena la bandeja.
- **Solo con el email confirmado:** no se le escribe a una dirección que nadie confirmó. Las novedades esperan.
- **Sin el arranque:** el primer barrido corre a los 30 minutos de subir el servidor, así un deploy no dispara emails.
- **Límites:** el tope de 100 se controla antes de guardar, así dos guardados simultáneos al borde pueden dejar 101. Al borrar un producto se borran sus favoritos; uno que quedó huérfano por otro camino se limpia al abrir "Mis favoritos".

### Accesibilidad y celular

- El corazón es un `<button>` con `aria-pressed` y nombre fijo ("Guardar en favoritos: Mouse…"); mide 44 × 44 px en las tarjetas. No se deshabilita mientras espera, para no perder el foco del teclado.
- En "Mis favoritos", cada casilla y cada "Quitar" nombran su producto para el lector de pantalla. Al quitar uno, el foco pasa al siguiente; si era el último, al link del estado vacío.
- En la vista de lista en pantallas chicas, el texto de la tarjeta deja lugar al corazón. El color (`--fav`) tiene su variante en cada tema y su contraste está en `test/theme.test.js`.

### Tests

`test/favorites.test.js` (28): permisos sin sesión y entre personas, guardar dos veces y a la vez, productos pausados, ids inválidos y operadores, tope, borrado de productos, avisos (solo `true` o `false`, prender de nuevo), y los emails: baja, baja de menos del 1 %, suba, vuelta del stock, pausado, varias novedades en un email, avisos apagados, email sin confirmar, 12 horas, email que falla, dos barridos a la vez, cuentas sin el campo nuevo y escapado. Además, las vistas: corazones marcados, detalle agotado, "Mis favoritos" con escapado y estado vacío.

---

## Limpieza de bases en memoria abandonadas (15/12/2026)

### Qué cambió

- `npm run dev:memory`, `npm test` y el servidor de punta a punta ya no dejan basura en el disco cuando se cortan a la mitad. Antes, cada corrida interrumpida dejaba una carpeta `mongo-mem-*` de unos 200 MB en la carpeta temporal del sistema; se habían juntado más de 6 GB.
- Al arrancar, `dev:memory` avisa cuántas bases abandonadas borró.

### Piezas

| Pieza | Dónde | Qué hace |
|---|---|---|
| `limpiarBasesAbandonadas()` | `scripts/mongo-memoria.js` | Recorre la carpeta temporal y borra las `mongo-mem-*` cuyo `mongod` ya no corre |
| `iniciarMongoEnMemoria()` | `scripts/mongo-memoria.js` | Limpia y después levanta la instancia nueva; la usan `dev-memory.js`, `e2e-server.js` y `test/setup.js` |
| Cierre único | `scripts/dev-memory.js`, `scripts/e2e-server.js` | Un segundo Ctrl+C no vuelve a ejecutar el cierre |

### Cómo funciona

1. `mongodb-memory-server` crea una carpeta temporal por instancia y la borra en `mongod.stop()`. Si el proceso de Node muere antes (Ctrl+C que npm corta sin esperar, una terminal cerrada, un `taskkill`), el `stop()` nunca corre y la carpeta queda.
2. Mientras corre, `mongod` escribe su PID en `mongod.lock` dentro de esa carpeta, y lo vacía al cerrarse bien.
3. Antes de levantar una base nueva, `limpiarBasesAbandonadas()` mira cada carpeta `mongo-mem-*`:
   - si el lock tiene un PID y ese proceso existe (`process.kill(pid, 0)`), la base está en uso y no se toca;
   - si el lock no se puede leer, también se deja (en Windows un archivo bloqueado es señal de que algo lo usa);
   - si no hay PID (lock vacío o inexistente) y la carpeta tiene más de 10 minutos, se borra; si es más nueva, puede estar arrancando y se deja.
4. Los errores al borrar se ignoran: lo que no se pudo borrar queda para la próxima vez.

### Por qué así

- **El cierre ordenado no alcanza:** los manejadores de `SIGINT` ya existían, pero en Windows no siempre llegan a correr. Limpiar al arrancar cubre todos los casos, también un proceso matado a la fuerza.
- **Por PID y no por antigüedad:** una corrida de tests de otra app (o la biblioteca en paralelo) puede tener su base abierta hace horas. Solo se borra lo que no tiene un proceso vivo detrás.
- **Sin dependencias nuevas:** son unas líneas con `node:fs`.

### Tests

`test/mongoMemoria.test.js` arma carpetas falsas en un directorio temporal propio: borra la de un PID que ya terminó y respeta la del proceso actual, borra las viejas sin PID y deja la que recién arranca, no toca carpetas con otro nombre y no falla si la carpeta no existe. Además se probó a mano matando con `taskkill /F` un proceso con su base levantada: la carpeta quedó y la limpieza siguiente la borró.

---

## Ajustes del pago por transferencia: plazo vencido, centavos y comprobantes (17/12/2026)

Los nueve puntos de prioridad media que dejó la misma revisión del PR #36.

### Qué cambió

- **Plazo vencido:** entre el vencimiento y el barrido de 10 minutos la compra sigue "pendiente", pero la página ya no muestra los datos para transferir ni el formulario. Dice "Plazo vencido" y que la compra se va a cancelar.
- **Centavos:** el monto a transferir se muestra con centavos cuando los tiene (`exactMoney`, en `src/utils/money.js`): en la página, en los emails de la transferencia, en la confirmación y en la cola de ventas.
- **Tope de comprobantes:** con 6 archivos el formulario sigue disponible para mandar solo el número de operación; desaparece únicamente la carga de archivos.
- **Cuenta de la compra en la revisión:** ventas y el administrador ven la cuenta guardada en la compra mientras revisan, aunque los datos de la tienda hayan cambiado después. El texto no invita a transferir.
- **Comprobantes reusados:** `findDuplicates` busca el número de operación y las huellas de todos los archivos en las otras compras (no en los archivos guardados, que se borran a los 90 días). Se calcula al recibir el comprobante y otra vez al mirar la compra y la cola, así se detectan también dos envíos que llegaron a la vez y los archivos de un envío rechazado.
- **Número de un envío rechazado:** cada envío guarda su número de operación, o ninguno. Un número rechazado ya no llega al pago confirmado ni al email. El formulario tampoco lo trae escrito: si estuviera precargado, quien sube solo otro archivo lo mandaría de nuevo sin darse cuenta. Lo que ya se mandó se sigue viendo en "Lo que mandaste".
- **Después de confirmar o rechazar:** el registro, el plazo de borrado de los comprobantes y el email corren por separado. Si uno falla, los demás siguen y la revisión queda hecha. El registro se reintenta una vez y `closeForgottenReceipts` (cada 10 minutos, junto al vencimiento) pone el plazo que haya faltado.
- **Página de arrepentimiento:** distingue "Comprobante en revisión" y explica el reintegro según la forma de pago.
- **Arrepentimiento después de un rechazo:** si la compra ya tuvo un comprobante o un número, el email promete devolver la transferencia si se acreditó, aunque la compra haya vuelto a "pendiente".

### Tests

En `test/transfer.test.js`, bloque "plazo vencido, centavos y comprobantes": un test por cada punto, y uno más para el rechazo cuyo registro falla.

---

## Arreglos de la revisión del pago por transferencia (16/12/2026)

La revisión automática del PR #36 llegó después de unirlo. Estos son los cinco puntos graves que marcó y cómo se cerraron.

### Qué cambió

- **Carga de comprobantes:** antes de recibir los archivos se comprueba que la compra sea del comprador, se pague por transferencia, espere el comprobante y no esté vencida. Además, cada cuenta puede tener una sola carga en curso y el servidor acepta hasta 8 a la vez (`limitReceiptUploads`). Pasado el tope responde 429 (misma cuenta) o 503 (servidor lleno).
- **Caché de la cuenta bancaria:** `clearBankCache()` sube una generación. Una lectura que empezó antes de un cambio devuelve su resultado, pero no lo guarda en la caché, así la cuenta vieja no vuelve durante 30 segundos.
- **Avisos del cambio bancario:** cada aviso se guarda en `BankNotice` antes de mandarlo. Si Brevo falla, se reintenta a los 5, 15, 30 y 60 minutos (`retryBankNotices`, cada 5 minutos desde `server.js`). Si sigue fallando, queda `banco.aviso-fallido` en el registro de cambios del panel. La respuesta de la confirmación dice cuántos avisos quedaron pendientes.
- **Revisión con una pestaña vieja:** la pantalla de revisión manda `submittedAt`, la fecha del envío que muestra. Confirmar y rechazar la exigen en la actualización atómica: si el comprador mandó otro comprobante desde entonces, responde 409 y pide recargar.
- **Arrepentimiento y confirmación a la vez:** confirmar el pago exige `withdrawal.code: null` en la misma actualización, como ya hacía el avance del envío. Si el comprador pidió el arrepentimiento, no se confirma.

### Tests

En `test/transfer.test.js`: lectura de la caché durante un cambio, aviso fallido que se reintenta y sale, aviso que agota los reintentos y queda en el panel, compra inexistente que responde antes de mirar los archivos, tope de cargas por cuenta y total, pestaña vieja que no confirma ni rechaza, y confirmación bloqueada por el arrepentimiento.

---

## Pago por transferencia bancaria (14/12/2026)

### Qué cambió

- **Checkout:** si el administrador la activó, aparece "¿Cómo querés pagar?" con Mercado Pago y **transferencia bancaria**. Con transferencia, el botón pasa a "Reservar y ver los datos para transferir" y la compra se crea sin ir a Mercado Pago.
- **Compra:** muestra la cuenta (titular, banco, CBU/CVU, alias, CUIT y monto, con botones para copiar) y un formulario para mandar **el comprobante y/o el número de operación**: al menos uno es obligatorio. Los productos quedan reservados 48 horas.
- **Estados:** "Esperando tu transferencia" → (comprobante) "Esperando confirmación" → (ventas o el administrador ve la plata) "Pagada" y el envío pasa a "Preparando". Si el comprobante no alcanza, vuelve a "Falta un dato" con el motivo y 24 horas más.
- **Panel de ventas:** arriba, la cola "Transferencias por confirmar" con monto, número de operación y aviso si el comprobante parece reusado. En el detalle, ventas o el administrador abre los comprobantes y confirma o rechaza con un motivo que le llega al comprador.
- **Panel del administrador → Transferencia bancaria:** los datos de la cuenta, el interruptor para ofrecer o no la transferencia, el formulario para cambiarlos y los últimos movimientos.
- **Emails nuevos:** datos para transferir, comprobante recibido, aviso a la tienda de un comprobante para revisar, comprobante rechazado, confirmar el cambio de datos bancarios y aviso de que cambiaron. El de compra confirmada dice "Confirmamos tu transferencia" y el número de operación.
- **Mercado Pago:** el número de operación es el id del pago que informa su API; se muestra con ese nombre en la compra, el panel y los emails.

### Cómo funciona

| Pieza | Archivo | Para qué |
|---|---|---|
| Validación de la cuenta | `src/utils/bankAccount.js` | CBU/CVU (22 dígitos, dos dígitos verificadores), CUIT (módulo 11), alias, texto del titular y del banco |
| Datos bancarios | `src/services/bank.service.js`, `src/models/bankChange.model.js` | Pedido del cambio con contraseña, link de confirmación, aplicar, avisar y registrar |
| Comprobantes | `src/models/receipt.model.js`, `src/utils/receiptUpload.js` | Archivos en MongoDB, tipo confirmado por los primeros bytes, borrado a los 90 días |
| Transferencia | `src/services/transfer.service.js` | Crear con la copia de la cuenta, mandar el comprobante, confirmar, rechazar, cola del panel y ver un comprobante |
| Orden | `src/models/order.model.js` | Estado `por-confirmar`, `payment.provider` y el subdocumento `transfer` |
| Emails | `src/utils/transferEmails.js`, `src/utils/bankEmails.js` | Con el formato de la tienda (`renderEmail`) |
| Rutas | `POST /api/orders/:oid/transfer`, `.../transfer/confirm`, `.../transfer/reject`; `GET /api/settings/bank`, `POST /api/settings/bank/change`, `POST /api/settings/bank/confirm`, `PUT /api/settings/bank/enabled`; `GET /orders/:oid/comprobantes/:rid`, `GET /admin/datos-bancarios/confirmar` | |

**Cambiar los datos bancarios** (solo el administrador general):
1. Carga los datos y su contraseña. El servidor valida CBU y CUIT con sus dígitos verificadores, comprueba la contraseña (5 intentos cada 15 minutos, como el ingreso) y guarda el pedido con el hash de un token que vence a los 30 minutos.
2. Le llega un email con los datos y un link. Abrir el link muestra la cuenta nueva junto a la actual y un botón; **abrirlo no cambia nada**.
3. El botón confirma con un `findOneAndDelete` del pedido atado a quien lo hizo: el link sirve una vez y no lo puede usar otro administrador. Se aplica, se registra y se manda un aviso a todos los administradores con el CBU viejo y el nuevo enmascarados, quién y desde qué IP.
4. Activar la transferencia es aparte y también queda registrado. Apagarla no pide nada.

**Pagar con transferencia:**
1. `createOrderFromCart` lee `paymentMethod`. Con transferencia (y la tienda ofreciéndola) guarda una **copia de la cuenta** en la orden y un plazo de 48 horas.
2. `submitTransfer` recibe hasta 3 archivos de 2 MB (JPG, PNG, WebP o PDF) en memoria y/o el número de operación. Guarda cada archivo con su SHA-256, busca el mismo número o el mismo archivo en otras compras, y pasa la orden a `por-confirmar` con un `findOneAndUpdate` condicionado a `pendiente`. Si otro envío ganó, borra los archivos que acaba de guardar.
3. `confirmTransfer` (ventas o administrador) pasa de `por-confirmar` a `pagada` de forma condicional, arranca el envío, registra quién confirmó y manda el email de compra confirmada. Los comprobantes quedan con `deleteAfter` a 90 días y un índice TTL los borra.
4. `rejectTransfer` vuelve a `pendiente` con el motivo y 24 horas de plazo.
5. `expireStaleOrders` cancela las transferencias sin comprobante pasado su plazo; las de Mercado Pago siguen con sus 2 horas. Las que esperan confirmación no vencen.

### Por qué

- **Datos bancarios en el panel y no en variables de entorno:** el encargado los cambia sin depender del desarrollador ni reiniciar la tienda, y queda un registro propio (el plan gratuito de Render no guarda historial de variables). El riesgo es que una sesión robada cambie el CBU para desviar pagos; por eso el cambio pide la contraseña **y** la casilla de email, avisa a todos los administradores y cada compra guarda la cuenta que vio el comprador.
- **Dígitos verificadores:** un CBU mal copiado manda la plata a otra cuenta o la hace rebotar. El mismo cálculo que hace el home banking ataja el error antes de mostrarlo a los compradores.
- **Comprobantes en MongoDB:** el disco de Render se borra en cada deploy, y un servicio de archivos (Cloudinary, S3) sumaba otra cuenta y más claves. Con 2 MB por archivo y borrado a los 90 días entra en los 512 MB del plan gratuito de Atlas. Si el volumen crece, el paso siguiente es moverlos a almacenamiento de objetos.
- **Tipo por los primeros bytes:** el navegador declara el tipo que quiera. Un "PNG" que no empieza con la firma de PNG se rechaza; SVG no se acepta porque puede llevar scripts.
- **Ver un comprobante:** ruta con sesión (dueño, ventas o administrador), `Cache-Control: private, no-store`, `nosniff` y una política de contenido `sandbox` sin nada permitido. Los PDF se descargan en vez de abrirse, porque el visor de PDF del navegador no funciona con esa política.
- **Confirmar por la plata y no por el comprobante:** un comprobante se puede editar. La pantalla y el email a la tienda lo dicen, y el aviso de número o archivo repetido ayuda a detectar uno reusado.
- **Estado propio `por-confirmar`:** así la compra no vence mientras espera a la tienda, no entra en la cola de despacho (que solo lista pagadas) y se distingue en el panel de ventas y en "Mis compras".
- **Arrepentimiento:** con el comprobante sin revisar la compra se cancela y el email aclara que, si la transferencia se acreditó, se devuelve a la cuenta de origen. Con la compra pagada, el reintegro es por transferencia.

### Tests

`test/transfer.test.js` (25 tests):
- CBU, CVU y CUIT válidos e inválidos;
- el cambio de datos se aplica recién con el link, avisa a todos los administradores, queda registrado y el link sirve una vez;
- contraseña incorrecta (y bloqueo a los 5 intentos), CBU o CUIT mal copiados, campos extra y operadores no guardan nada;
- ventas y compradores reciben 403; el link no sirve a otro administrador ni vencido; tres confirmaciones a la vez aplican una;
- no se activa sin cuenta; activar y apagar queda registrado;
- el checkout no ofrece la transferencia apagada, guarda la copia de la cuenta (aunque después cambie), reserva 48 horas y manda los datos por email; Mercado Pago no puede pagar esa compra;
- el comprobante pasa a "esperando confirmación", avisa a ventas y al administrador y ya no vence; alcanza con el número o con un PDF;
- envíos vacíos, archivos falsos, SVG, de más de 2 MB, más de 3 archivos y números inválidos se rechazan sin guardar nada; compras ajenas, de Mercado Pago o ya enviadas también;
- dos envíos a la vez dejan una transición y ningún archivo suelto; el número o archivo repetido se marca y solo lo ve la tienda;
- confirmar deja la compra pagada, arranca el envío, registra y avisa; el comprador no puede confirmar; dos confirmaciones a la vez aplican una;
- rechazar exige motivo, lo escapa en el email, da 24 horas y permite reenviar;
- el comprobante lo ven solo el dueño y la tienda, con las cabeceras de aislamiento; los PDF se descargan; borrado responde 410;
- vencimiento a las 48 horas sin tocar la regla de 2 horas; arrepentimiento con el comprobante enviado; compras viejas sin forma de pago siguen como antes.

`e2e/transfer.spec.js` (escritorio y celular): registro, checkout con transferencia, cuenta en pantalla y por email, error junto al campo sin comprobante, subida del comprobante, el administrador lo ve en la cola y confirma, y el comprador recibe la confirmación con el número de operación.

---

## Tema claro en la familia del índigo (15/12/2026)

### Qué cambió

- El tema claro tenía la franja de arriba y el pie en índigo, pero el resto seguía en ciruela (un tono vino): los rótulos de las categorías, las etiquetas de la vitrina del inicio, el texto de los botones verdes, los títulos y el texto general, y un tinte rosado en fondos, tarjetas y bordes. Ahora todo va en la familia del índigo `#140d4f`.
- Los botones principales siguen verdes, con el texto en índigo en lugar de ciruela, en claro y en oscuro.
- También cambian el fondo del encabezado, la etiqueta "sin stock", la sombra y el fondo detrás de los diálogos, el color de la barra del navegador en celular (`theme-color`), el favicon y los emails (franja, botón y textos).
- El tema oscuro (grafito) no tenía ciruela: solo cambia el texto de los botones verdes.

### Cómo funciona

| Token (claro) | Antes | Ahora |
|---|---|---|
| `--bg` / `--bg-2` | `#f5f1f4` / `#ece8f4` | `#f3f2f8` / `#eae8f4` |
| `--surface` / `--surface-2` | `#fcfafb` / `#ede6ec` | `#fbfbfe` / `#ecebf5` |
| `--border` / `--border-hover` / `--border-strong` | `#ddd2db` / `#bfafbc` / `#85738a` | `#d9d7e8` / `#b9b5d3` / `#75719a` |
| `--text` / `--text-soft` / `--muted` | `#1c0b19` / `#3f2d3c` / `#5e4b5b` | `#140d4f` / `#353160` / `#56527a` |
| `--on-accent`, `--caption-bg` | `var(--ciruela)` | `var(--indigo)` |

El token `--ciruela` se quitó de `public/css/styles.css`; la paleta de los emails (`src/utils/emailLayout.js`) usa los mismos valores.

### Por qué

- **Una sola familia de color:** el índigo ya era el color de la franja y el pie. Con el ciruela en el resto, la página tenía dos oscuros distintos peleando, y los neutros rosados se veían sucios junto al azul.
- **Verde con índigo y no todo índigo:** el verde es lo más reconocible de la tienda y marca la acción principal. Con texto índigo se lee igual de bien que con ciruela (9,4:1 sobre verde, 12:1 sobre menta) y queda en la misma familia que el pie.
- **Contraste medido** sobre fondo, campos, tarjeta y superficie 2: texto 14,5:1 o más, secundario 6:1 o más, precios y links 4,9:1 o más, bordes de campos 3,8:1 o más.

### Tests

`test/theme.test.js` mide cada par de colores contra los valores reales del CSS en los dos temas. Ahora también comprueba que no quede ningún ciruela en la hoja de estilos y que los botones verdes y los rótulos de categoría usen el índigo.

Revisado en el navegador: inicio, categorías, catálogo, detalle de producto y checkout, en 1280 y 375 px, en claro y en oscuro.

---

## Fotos de productos en la base, achicadas en el navegador (15/12/2026)

### Qué cambió

- Las fotos que sube el administrador ya no van al disco (`public/image/uploads/`), que Render borra en cada deploy o reinicio: se guardan en MongoDB y se sirven en `/image/subidas/<id>.webp`.
- El formulario del producto pide el formato a la vista: JPG, PNG o WebP, con el lado más corto de al menos 400 px. El navegador la achica a 1200 px como máximo y la convierte a WebP (o JPG si no sabe hacer WebP) antes de subirla: una foto de celular de varios MB queda en unos 100 a 200 KB.
- Una foto nueva se puede **elegir** de la compu, **arrastrar** al recuadro, **pegar** con Ctrl+V (por ejemplo, copiada de otro sitio o una captura) o **traer de un link**:
  - "Traer y guardar": el servidor la descarga, el navegador la achica y queda una copia en la tienda;
  - "Usar el link sin copiar": la dirección `https` queda tal cual como foto del producto.
- Al elegir una foto subida aparece "Borrar esta imagen subida", que no deja borrarla si la usa un producto o una compra.
- El selector muestra las fotos subidas (fecha, medidas, peso y si vinieron de un link) y todas las de fábrica, incluidas las del catálogo de ejemplo (`/image/productos/`).
- **Corregido:** al editar un producto con una foto que no estaba en la lista (las del catálogo de ejemplo, o un link), el selector quedaba vacío. Ahora la foto actual aparece elegida.

### Cómo funciona

| Pieza | Archivo | Para qué |
|---|---|---|
| Reglas | `public/js/imageRules.js` | Formatos, lado mínimo, 1200 px, calidad y tope de 1 MB, iguales para el panel y el servidor |
| Achicar | `public/js/imageResize.js` | `createImageBitmap` + canvas → WebP (o JPG con fondo blanco), una segunda pasada si quedó pesada |
| Panel | `public/js/admin.js`, `src/views/admin.handlebars` | Elegir, arrastrar, pegar, link, borrar y la foto actual en el selector |
| Formato y medidas | `src/utils/imageInfo.js` | Lee tipo, ancho y alto del encabezado de PNG, JPEG y WebP, sin librerías |
| Guardar y servir | `src/models/productImage.model.js`, `src/services/productImages.service.js`, `src/routes/productImages.route.js` | Archivo, medidas, huella SHA-256 y origen; listado del panel; borrado protegido |
| Traer de un link | `src/utils/remoteImage.js`, `POST /api/products/images/fetch` | Descarga con los controles de abajo y se la devuelve al panel |

1. El panel lee la foto con `createImageBitmap`, comprueba el formato y el lado mínimo, la dibuja en un canvas a 1200 px y la exporta en WebP con calidad 0,85.
2. `POST /api/products/images` la recibe en memoria (hasta 1 MB), vuelve a leer tipo y medidas desde los bytes (no el tipo que declara el navegador) y la guarda. Si la misma foto ya estaba (misma huella), devuelve esa en lugar de guardar otra copia; un índice único resuelve dos subidas iguales a la vez.
3. `GET /image/subidas/<id>.<ext>` responde con `Cache-Control: public, max-age=31536000, immutable` y un `ETag` con la huella: cada foto tiene su propio id y nunca cambia, así que el navegador la pide una sola vez. Va antes de leer la sesión, porque una imagen no la necesita.
4. "Traer y guardar" llama a `POST /api/products/images/fetch`, que descarga la imagen y se la devuelve al panel; el panel la achica y la sube como cualquier otra, con el link anotado como origen. Traerla no guarda nada por sí sola.

### Por qué

- **En la base y no en un servicio de archivos:** no suma cuentas, claves ni dependencias, y alcanza para el tamaño de la tienda. Achicadas, las fotos pesan unos 100 KB: entran miles en los 512 MB de Atlas gratis. Si algún día el catálogo crece mucho, cambiar a Cloudinary o R2 toca el servicio de imágenes y la ruta que las sirve, no el panel ni los productos.
- **Las de fábrica siguen en el repo:** no se pierden en los deploys (están en git), el seed y los tests las necesitan como archivos, y servirlas desde la carpeta no le suma consultas ni transferencia a Atlas.
- **Achicar en el navegador:** el servidor no necesita una librería de imágenes (las buenas, como sharp, traen binarios nativos), y la foto viaja ya liviana. El servidor igual comprueba tipo, medidas y peso, porque al endpoint se lo puede llamar sin el panel.
- **Traer de un link desde el servidor:** el navegador no puede leer los píxeles de una imagen de otro sitio (CORS). Que el servidor pida una dirección escrita por alguien abre la puerta a usarlo para llegar a la red interna (SSRF). Por eso `remoteImage.js`:
  - acepta solo `https` en el puerto 443, sin usuario ni contraseña en el link;
  - resuelve cada nombre y rechaza si alguna dirección es privada, local, reservada o de metadatos de la nube (`169.254.169.254`); la conexión usa esa misma resolución (`lookup` propio), así no hay una segunda consulta que se pueda cambiar en el medio;
  - sigue hasta 3 redirecciones revisando cada una;
  - corta a los 10 segundos y a los 15 MB, y exige que sea una imagen PNG, JPEG o WebP de verdad.
- **"Usar el link sin copiar" sigue existiendo:** ya se podía, y sirve para fotos del fabricante que se actualizan. El panel avisa que si el otro sitio la borra, el producto se queda sin foto.
- **Borrado protegido:** las compras guardan la foto que tenía el producto al comprarse. Borrar una foto en uso rompería "Mis compras".

### Tests

`test/uploads.test.js` (15 tests, reemplaza a los de la carpeta):
- lectura de tipo y medidas de PNG, JPG y WebP; SVG y GIF no pasan;
- subir guarda en la base, sirve con caché inmutable y responde 304 con el ETag;
- JPG y PNG también; la misma foto dos veces (o tres a la vez) queda una sola;
- el link de origen se anota y uno interno se rechaza;
- fotos chicas, sin achicar, falsas, SVG o de más de 1 MB se rechazan sin guardar nada; solo el administrador sube, trae o borra;
- un producto con la foto subida la muestra; una dirección inventada da 404;
- el selector del panel ofrece las subidas y las de fábrica, y pide el formato;
- borrar protege las fotos de productos y de compras;
- traer de un link sigue redirecciones y no guarda nada; rechaza páginas, fotos chicas, redirecciones a direcciones internas, bucles y links `http`, a IP privadas, `localhost`, con usuario o con otro puerto;
- `isPublicAddress` y la resolución bloquean las direcciones internas; las fotos de fábrica se siguen sirviendo.

`e2e/productImages.spec.js` (escritorio y celular): el administrador abre un producto nuevo, una foto de 300 × 200 se rechaza con el motivo, una de 2400 × 1800 queda en 1200 × 900, elegida en el selector y servida con caché inmutable.

Revisado a mano en el navegador: una imagen de 11,3 MB quedó en 408 KB; una pegada con Ctrl+V, una arrastrada y una traída de un link real (219 KB en PNG → 71 KB en WebP, con la transparencia) se subieron y quedaron elegidas.

---

## Tres roles: comprador, ventas y despacho, administrador general (14/12/2026)

### Qué cambió

- Hay un rol nuevo, **ventas y despacho**, entre el comprador y el administrador:
  - ve **Ventas** y **Envíos** en el panel, el detalle de cualquier compra y despacha (número de seguimiento, lista para retirar, entregada);
  - no ve **Productos** ni **Usuarios**, ni las tarifas de envío, y la API le responde 403 si intenta cambiar productos, ajustes o roles.
- El **administrador general** (el `admin` de siempre) tiene una pantalla nueva, **Usuarios y roles** (`/admin/usuarios`):
  - qué puede hacer cada rol, en tres tarjetas;
  - el equipo de la tienda y una búsqueda por el principio del email;
  - un botón para dar o quitar el rol de ventas, con confirmación;
  - los últimos 20 cambios de rol: cuándo, a quién, de qué a qué y quién lo hizo.
- En el encabezado, ventas ve "Panel de ventas" y el administrador "Administrar".
- `npm run dev:memory` crea también `ventas@tienda.test`.

### Cómo funciona

| Pieza | Archivo | Para qué |
|---|---|---|
| Roles | `src/utils/roles.js` | `ROLES`, nombres para mostrar, `isStaff`, roles que se asignan desde el panel y la primera página del panel de cada uno |
| Permisos | `requireRole(...roles)`, `requireAdmin`, `requireStaff` en `src/middlewares/auth.middleware.js` | `requireStaff` deja pasar a ventas y al administrador; las vistas reciben `isAdmin`, `isStaff` y `panelHome` |
| Cambio de rol | `changeRole` en `src/services/users.service.js`, `PATCH /api/users/:uid/role` | Valida, cambia y registra |
| Registro de cambios | `src/models/auditLog.model.js` | Quién, qué, sobre quién, antes, después, IP y fecha |
| Pantalla | `src/views/adminUsers.handlebars`, `partials/userRoleTable.handlebars`, `public/js/adminUsers.js` | Equipo, búsqueda, botones e historial |

1. El valor de `role` sigue siendo `"user"` o `"admin"` para las cuentas que ya existían, y se suma `"ventas"`. No hay migración: las cuentas de Atlas quedan como estaban.
2. `changeRole` acepta solo `"user"` o `"ventas"`, rechaza la propia cuenta y las de administradores, y cambia el rol con un `findOneAndUpdate` condicionado al rol que leyó. Si dos pedidos llegan a la vez, el segundo no encuentra el rol viejo y no escribe un segundo registro.
3. El rol se lee de la base en cada pedido (`attachUser`), así que dar o quitar el rol aplica en el siguiente clic de esa persona, sin que tenga que volver a iniciar sesión.
4. Ventas no se cuenta como visita en las estadísticas de productos, igual que el administrador.

### Por qué

- **Valores de siempre para los roles viejos:** cambiar `"admin"` por otro nombre obligaba a migrar las cuentas de Atlas y abría una ventana en la que un deploy a medias dejaba sin panel al administrador.
- **El administrador general no se crea desde el panel:** una sesión robada de un administrador no puede crear otro administrador para quedarse, ni sacar al dueño. Se crea con `npm run seed` (`ADMIN_EMAIL`, `ADMIN_PASSWORD`), que exige acceso a la base.
- **Ventas no ve las tarifas ni el catálogo:** despachar no necesita cambiar precios, y un error en una tarifa o en un precio se cobra en todas las compras siguientes.
- **Registro aparte y sin rutas para editarlo:** un cambio de permisos tiene que poder reconstruirse después. El email del que hizo el cambio se copia para que el registro siga teniendo sentido aunque esa cuenta se borre.
- **Búsqueda por el principio del email:** usa el índice único de `email` en vez de recorrer todas las cuentas; el texto se escapa, así una búsqueda como `(a+)+$` no cuelga la base. Se suma un índice en `role` para listar el equipo.
- **En celular** las tablas de usuarios pasan a tarjetas (nombre, rol y botón uno debajo del otro) y la barra del panel ajusta el relleno para que las cuatro secciones entren en 320 px.

### Tests

`test/roles.test.js` (13 tests):
- ventas ve ventas, envíos y el detalle de cualquier compra, y despacha;
- ventas recibe 403 en el catálogo, los ajustes, los roles y la pantalla de usuarios, sin cambiar nada;
- el panel de envíos no le muestra las tarifas ni las secciones del administrador;
- el encabezado lleva a ventas a su panel; el comprador no ve ninguno, ni compras ajenas, ni puede despachar;
- dar el rol aplica sin volver a iniciar sesión, queda registrado y se puede quitar; repetir un rol no registra nada;
- no se crea ni se quita un administrador general desde el panel, ni se cambia el rol propio;
- roles inválidos, operadores de Mongo, arrays, textos de 10.000 caracteres, ids rotos y campos extra (`email`, `sessionVersion`) no cambian nada;
- tres cambios a la vez dejan un solo registro;
- la pantalla escapa los nombres y las búsquedas con caracteres de regex no rompen;
- una cuenta vieja sin el campo `role` sigue entrando como comprador.

`e2e/roles.spec.js` (escritorio y celular): el administrador busca una cuenta nueva, le da el rol con la confirmación y lo ve en el historial; esa persona entra al panel de ventas desde el menú de la cuenta, ve Ventas y Envíos sin las tarifas, y `/admin` le responde 403.

---

## Emails con el formato de la tienda (14/12/2026)

### Qué cambió

- Los seis emails de la tienda salen con la identidad visual del sitio: confirmar el email, crear una contraseña nueva, compra confirmada, compra despachada, lista para retirar y arrepentimiento.
- Cada uno tiene la franja ciruela con el nombre en menta, una etiqueta de estado con color ("Pago aprobado", "En camino", "Falta un paso"), un título grande, el detalle de la compra cuando corresponde, una caja con el dato que hay que guardar (número de operación, de seguimiento, de trámite, dirección del local) y un botón verde para ir a la compra.
- El número de pago de Mercado Pago ahora se llama "N.º de operación", como en el comprobante de Mercado Pago.
- `npm run emails:preview` escribe todos los emails con datos de ejemplo en `.emails/` (fuera del repo) para revisarlos en el navegador sin mandar nada.

### Cómo funciona

| Pieza | Archivo | Para qué |
|---|---|---|
| `renderEmail` | `src/utils/emailLayout.js` | Recibe los datos del email (etiqueta, título, saludo, párrafos, detalle, total, caja destacada, botón, aclaración) y devuelve `{ html, text }` |
| Armados por email | `orderPaidEmail`, `shippingEmail`, `withdrawalEmail` en `src/utils/orderEmails.js`; `verificationEmail` y `resetEmail` | Asunto y contenido de cada email, sin tocar la base |
| Envíos | `sendOrderPaidEmail`, `sendShippingEmail`, `sendWithdrawalEmail`, `sendVerificationEmail`, `sendResetEmail` | Buscan a quien recibe y llaman a `mailer.send`, igual que antes |
| Vista previa | `scripts/preview-emails.js` | Llama a los armados con una compra de ejemplo y escribe `.html` y `.txt` |

1. Cada email describe su contenido como datos; `renderEmail` arma con ellos el HTML y el texto plano. Las dos versiones salen del mismo objeto, así no pueden decir cosas distintas.
2. El HTML es una tabla de 600 px con los estilos en línea. En pantallas de menos de 620 px ocupa todo el ancho con menos margen.
3. Los colores son los tokens de `public/css/styles.css`: ciruela, verde, menta y los neutros del tema claro; los del tema oscuro (grafito) van en un `@media (prefers-color-scheme: dark)`.
4. Los envíos no cambiaron: siguen saliendo una sola vez en la misma transición que antes (pago aprobado, envío que avanza, pedido de arrepentimiento).

### Por qué

- **Tablas y estilos en línea:** Gmail y Outlook descartan buena parte del CSS de un `<style>`, y Outlook de escritorio no entiende flexbox ni grid. Lo que está en línea se ve igual en todos.
- **Sin imágenes:** el nombre de la tienda es texto. Muchos clientes bloquean las imágenes hasta que la persona las habilita, y Gmail no muestra SVG.
- **Modo oscuro:** Apple Mail, Mail de iOS y Outlook aplican el `@media`; Outlook.com usa los selectores `[data-ogsc]`. Gmail no lee esas reglas e invierte los colores por su cuenta: por eso la franja de arriba ya es oscura y el botón es verde con texto ciruela, que se lee bien invertido o no.
- **Botón "a prueba de balas":** una celda con fondo verde y un link con relleno, en lugar de un `<button>` o un link con `display:block`, que Outlook de escritorio dibuja como texto suelto.
- **Contraste medido:** texto del botón y de las etiquetas 10,1:1; texto secundario 7,7:1 en claro y 6,8:1 en oscuro; total 5,9:1 y 11,8:1. Las etiquetas de estado llevan además un ícono, así el color no es la única señal.
- **Sin MJML ni plantillas nuevas:** el formato es una sola función de unas 190 líneas. Una dependencia para compilar emails no se justifica con seis emails.
- **Escapado:** todo texto pasa por `escapeHtml` en el HTML (títulos de productos, nombres, direcciones, links). El texto plano no se escapa porque no se interpreta.
- **Armado separado del envío:** se puede probar y previsualizar cada email sin base ni Brevo.

### Tests

`test/emailLayout.test.js` (8 tests):
- los seis emails salen en HTML con el formato, preparados para el modo oscuro, y con texto plano;
- ninguno carga imágenes, hojas de estilo ni scripts de afuera;
- el texto plano trae el detalle, el total, el número de operación y el link;
- el dato clave de cada aviso va destacado (seguimiento, dirección del local, trámite, link de confirmación);
- un título, nombre o link con `<script>` sale escapado en el HTML;
- sin `APP_URL` el email sale sin botón; una compra vieja sin envío ni número de operación no lo rompe;
- el texto plano no deja líneas vacías de más.

Los tests de cada email (`orderEmail`, `shipping`, `emailVerification`, `passwordReset`) siguen pasando sin cambios, salvo el texto "N.º de operación".

---

## Mongoose 9.13.2 y driver de MongoDB 7.9.1 (14/12/2026)

### Qué cambió

- `mongoose` pasó de 9.12.3 a 9.13.2, fijada en `package.json`. Con ella el driver `mongodb` pasa de 7.8.0 a 7.9.1 (Mongoose 9.13 declara `mongodb ~7.9`).
- No cambia código de la tienda: la conexión (`src/config/db.js` con `dbOptions()`), los modelos y las consultas siguen igual.

### Por qué

- Aviso [GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj) en el driver, de 6.7.0 a 7.8.x: cuando un cliente usa autenticación `MONGODB-OIDC` con un callback propio (`OIDC_CALLBACK` u `OIDC_HUMAN_CALLBACK`) y la cadena de conexión trae `ENVIRONMENT`, el token se podía mandar a un host que no estaba en `ALLOWED_HOSTS`. Se corrige en 7.9.0.
- La tienda no usa OIDC: se conecta con usuario y clave (SCRAM) por `mongodb+srv://`, y la cadena sale de la variable de entorno `URI_MONGODB`, nunca de un dato del usuario. El riesgo real era nulo, pero el aviso aparecía en la auditoría de producción y tapaba cualquier aviso nuevo que sí importe.
- Se eligió subir Mongoose y no forzar el driver con un `override`: Mongoose 9.12.3 declara `mongodb ~7.8`, y forzar 7.9 dejaría una combinación que Mongoose no prueba. 9.13.2 tiene más de una semana publicada; 9.13.3 y 9.13.4 eran demasiado recientes.
- Lo que trae 9.13 además del driver: la opción de esquema `defaultSort` (solo actúa si se configura), mejoras de rendimiento en arrays de subdocumentos y validación, y arreglos chicos en alias de esquemas y tipos. Nada que la tienda use de otra manera.

### Tests

- Suite completa sobre `mongodb-memory-server`: 361 tests en verde, incluidos los de inyección NoSQL con `sanitizeFilter` y los de órdenes, pagos y envíos, que son los que más escriben en la base.
- Punta a punta con Playwright: 10 tests en escritorio y celular (registro, compra, pago de prueba y panel de ventas).

---

## Envíos: forma de entrega, seguimiento y despacho (11/12/2026)

### Qué cambió

- **Checkout:** antes de pagar, el comprador elige cómo recibir la compra:
  - Correo Argentino a domicilio o a sucursal;
  - Andreani a domicilio;
  - retiro en el local, sin costo.

  Carga quién recibe y, según la forma elegida, la provincia, la localidad, el código postal y la dirección. El total suma el envío en el momento. Los datos de la última compra se proponen solos.
- **Después de pagar:** la vuelta de Mercado Pago muestra "¡Gracias por tu compra!" y el seguimiento con cuatro pasos:
  1. pago aprobado;
  2. preparando;
  3. despachada (o lista para retirar);
  4. entregada.

  Muestra la fecha estimada de llegada, la dirección y, cuando se despacha, el número de seguimiento con un botón para copiarlo y el link al sitio del transportista.
- **Panel → Envíos (`/admin/envios`):**
  - las colas "Para preparar y despachar", "Listas para retirar" y "En camino";
  - la tabla de tarifas por forma de entrega y zona;
  - el monto desde el que el envío es gratis;
  - la dirección y el horario del local.
- **Detalle de la compra, como administrador:** "Marcar despachado" (pide el número de seguimiento), "Avisar que está lista para retirar" y "Marcar entregada".
- **Emails:**
  - el de compra confirmada dice cómo y dónde llega;
  - uno nuevo avisa el despacho, con el número de seguimiento, o que la compra está lista para retirar, con la dirección del local.
- **Insignias:** "Mis compras" y el panel de ventas muestran el estado del envío junto al del pago.

### Piezas

| Archivo | Qué hace |
|---|---|
| `src/utils/shipping.js` | Zonas (CABA, provincia de Buenos Aires, resto del país), las 24 provincias con su zona, las cuatro formas de entrega, `readShippingInput` (valida lo que manda el comprador), `shippingCost`, `formatAddress` y `addBusinessDays` |
| `src/services/settings.service.js` | `getShippingSettings` / `updateShippingSettings`: tarifas en el documento `envios` de `Setting`, con caché de 30 s como las cuotas |
| `src/models/order.model.js` | `subtotal` y `shipping` (forma, costo, contacto, dirección, estado, número de seguimiento y eventos con fecha); índice `{ status, shipping.status, createdAt }` para las colas del panel |
| `src/services/orders.service.js` | Valida el envío antes de tomar el carrito y guarda `total = subtotal + envío` |
| `src/services/payments.service.js` | El envío va como una línea más de la preferencia; el pago aprobado pasa el envío a "preparando" en la misma operación |
| `src/services/shipping.service.js` | `advanceShipping`: transiciones condicionales y el email de aviso |
| `src/utils/shippingView.js` | Opciones del checkout, pasos del seguimiento e insignias |
| `PATCH /api/orders/:oid/shipping` | Solo administrador: `{ status, trackingNumber }` |
| `GET/PUT /api/settings/shipping` | Solo administrador: tarifas, envío gratis y datos del local |
| `public/js/checkout.js`, `public/js/adminShipping.js` | Formulario de entrega, total en pantalla, copiar el número y guardar las tarifas |

### Cómo funciona

1. El checkout muestra solo las formas activas, cada una con su costo por zona en atributos `data-cost-*`. Al elegir la provincia, el navegador muestra el precio de cada opción y el total. Es solo ayuda: el que vale es el que calcula el servidor.
2. `POST /api/orders` lee únicamente `body.shipping`:
   - Acepta solo los campos esperados, todos como texto, con largo máximo.
   - Rechaza una provincia que no esté en la lista y un código postal que no tenga 4 números o el formato CPA.
   - Guarda solo los campos que usa esa forma: a sucursal no guarda calle, y el retiro no guarda dirección.
   - Si un dato está mal responde 400 con `field`, y el formulario marca ese campo. Esta validación va **antes** de tomar el carrito, así que un error no reserva stock.
3. El costo sale de la tabla del panel para la zona de la provincia. Si el subtotal llega al monto de envío gratis, el costo es 0 en todas las formas. El costo queda guardado en la orden: cambiar una tarifa después no cambia las compras hechas.
4. La preferencia de Mercado Pago suma la línea "Envío: …". La verificación de monto que ya existía compara el pago con `order.total`, que ahora incluye el envío: un pago por los productos solos no aprueba la compra.
5. Al aprobarse el pago, la misma actualización condicional que pasa la orden a "pagada" pasa el envío a "preparando" y registra el evento. Un aviso repetido no lo repite.
6. Cada avance desde el panel es un `findOneAndUpdate` cuyo filtro incluye:
   - el estado anterior;
   - `status: "pagada"`;
   - que la compra no tenga arrepentimiento.

   Un doble clic o dos administradores a la vez aplican una sola vez y mandan un solo email; el segundo recibe 409. Despachar exige el número de seguimiento: de 6 a 40 letras, números o guiones, guardado en mayúsculas. El retiro en el local no se "despacha": pasa a listo para retirar.
7. La llegada estimada suma días hábiles (sin feriados) desde el despacho o, si todavía no salió, desde el próximo día hábil.

### Por qué así

- **Tarifas propias y no la API de cada correo:** Correo Argentino (MiCorreo), Andreani y Mercado Envíos cotizan con contrato y credenciales de la cuenta comercial, que la tienda no tiene. Con tarifas por zona editables, el checkout funciona igual que en muchas tiendas chicas. La orden guarda el id de la forma y del transportista, así una cotización por API se puede sumar en `shippingCost` sin cambiar las órdenes.
- **Seguimiento con link al sitio y no un link directo con el número:** no hay una dirección pública y estable de esos sitios que abra el seguimiento con el número en la URL. Por eso el detalle muestra el número con un botón para copiarlo y el link a la página del transportista.
- **El envío como línea de la preferencia** y no con `shipments.cost`: así `transaction_amount` es el total de la orden y la verificación de monto que ya existía sigue sirviendo sin casos especiales.
- **Compras anteriores:** no tienen `subtotal` ni `shipping`. Se siguen viendo con el envío "A coordinar", el panel no las ofrece para despachar y `PATCH` responde 409. No hace falta migración.
- **Ingresos del panel de ventas:** suman el total, que ahora incluye el envío.

### Límites conocidos

- La zona sale de la provincia: todo el interior de la provincia de Buenos Aires paga lo mismo que el conurbano.
- No hay elección de sucursal: el paquete va a la de Correo Argentino más cercana al código postal, como avisa el checkout.
- La estimación no cuenta feriados.

### Tests

`test/shipping.test.js` (25):
- **Validación:** campos de más, operadores en lugar de texto, provincia y código postal inválidos, texto de 10.000 caracteres.
- **Costo:** costo por zona, envío gratis en el borde exacto y retiro sin costo; días hábiles con fin de semana.
- **Compra:** total con envío; un error no toca carrito, stock ni órdenes; forma desactivada rechazada.
- **Pago:** línea del envío en Mercado Pago; un pago sin el envío no aprueba; pasa a "preparando" al pagar; email con la dirección.
- **Despacho:**
  - permisos: 401 y 403;
  - número de seguimiento obligatorio;
  - doble despacho, en secuencia y a la vez, aplicado una sola vez con un solo email;
  - retiro con la dirección del local;
  - sin despacho en compras sin pagar, con arrepentimiento o anteriores a los envíos.
- **Panel:** validación de las tarifas; una tarifa nueva no cambia compras hechas.
- **Vistas:** checkout con los datos de la última compra escapados; detalle con seguimiento y sin acciones para el comprador; compra vieja "A coordinar"; panel solo para el administrador.

Los tests que no prueban envíos usan `PICKUP` (`test/helpers.js`), retiro sin costo, así sus totales no cambian. `e2e/checkout.spec.js` suma el error sin forma de entrega, el envío a Córdoba con su costo, el seguimiento después de pagar y el despacho desde el panel con el email al comprador, en escritorio y celular.

---

## Precios y nombres reales de los periféricos (10/12/2026)

### Qué cambió

Los 9 periféricos Redragon del catálogo inicial tenían precios de prueba ($200 a $620) al lado de productos de $750.000, nombres sin marca ni tildes ("Microfono Blazar GM300") y uno con el modelo equivocado: el "Cybill H510" es el **Cybill H312** (el H510 es la línea Zeus; la foto cargada es la del H312).

| Producto | Antes | Ahora |
|---|---|---|
| Micrófono Redragon Quasar GM200 | $540 | $59.990 |
| Webcam Redragon Hitman GW800 | $310 | $69.990 |
| Mouse Redragon K1NG M724 | $300 | $28.990 |
| Mouse Redragon Centrophorus M601 RGB | $200 | $22.990 |
| Auriculares Redragon Lamia 2 H320 | $260 | $67.990 |
| Auriculares Redragon Ares H120 | $450 | $26.990 |
| Micrófono Redragon Blazar GM300 | $620 | $99.990 |
| Auriculares Redragon Cybill H312 (código `CYBILL-H312`) | $410 | $86.990 |
| Mouse Redragon King Pro M916 | $480 | $69.990 |

Los precios salen de tiendas argentinas de hardware (Venex, Fullh4rd, Gezatek, HardGamers, Newmaster) en diciembre de 2026, redondeados a la cifra de tienda más cercana dentro del rango que publican.

### Cómo se aplica en Atlas

`src/data/products.js` tiene los datos nuevos, pero el seed no los lleva a la base: a propósito nunca pisa el precio ni el nombre de un producto que ya existe, para no borrar lo que cambie el administrador. Por eso hay una corrección aparte, `src/data/peripheralFixes.js`, que se corre una vez con `scripts/corregir-perifericos.js`:

- Sin argumentos solo informa qué haría; con `--aplicar` escribe.
- Toca un producto solo si sigue exactamente como se cargó (código, nombre y precio viejos). Si el administrador lo cambió, lo deja. El `updateOne` repite esa condición en el filtro, así que una edición que llegue en el medio tampoco se pisa.
- Reinicia el historial de precios con el precio nuevo. El de prueba no fue un precio real, y sin el reinicio el gráfico de 90 días mostraría una suba de $540 a $59.990.
- Cambia el código del Cybill a `CYBILL-H312`; como el seed busca por código, después no se duplica.
- Correrla dos veces no tiene efecto.

Las órdenes viejas guardan su propio nombre y precio, así que no cambian.

### Tests

`test/peripheralFixes.test.js`: datos nuevos con marca, tildes y precios reales; la prueba sin aplicar no escribe; aplicada corrige todo y deja un solo precio en el historial; repetirla no hace nada y el seed no duplica el Cybill; un producto cambiado desde el panel no se toca.

---

## Banners de categorías del mismo tamaño (10/12/2026)

### Qué cambió

Los banners ya medían lo mismo, pero el rótulo ocupaba una línea ("SSD M.2") o dos ("Motherboards AM5"). Con dos líneas la franja oscura empezaba 21 px más arriba, la zona de la foto se achicaba y la foto quedaba más alta que en el banner de al lado.

En `public/css/styles.css`, `.category-banner__label` reserva siempre dos líneas (`min-height: 2.6em` con `line-height: 1.3`) y centra el texto con `display: grid; place-items: center`. Como la medida está en `em`, acompaña el tamaño de letra más chico del celular.

### Cómo se probó

Medido en el navegador en 320, 375, 768 y 1280 px: en cada ancho, todos los banners tienen el mismo tamaño y la foto, la franja y la cantidad de productos empiezan a la misma altura. Revisado en tema claro y oscuro. `test/home.test.js` comprueba la regla del rótulo.

---

## Bajas de precio, medios de pago y stock en vivo (10/12/2026)

El cartel de beneficios del inicio (Mercado Pago, precios con historial y stock al momento) se reemplazó por tres piezas que muestran lo mismo con datos reales.

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| "Bajaron de precio" | `src/routes/views.route.js` (`pickPriceDrops`), `src/views/index.handlebars`, `partials/dealCard.handlebars` | Cinta con los productos a la venta que tienen una baja real: precio anterior tachado, precio actual y porcentaje |
| Medios de pago | `index.handlebars`, `public/image/pagos/*.svg` | Logos de Mercado Pago, Visa y Mastercard sobre placas blancas, con las cuotas sin interés si están activas |
| Stock en vivo | `src/routes/products.route.js` (`GET /api/products/:pid/stock`), `src/views/productDetail.handlebars`, `public/js/productStock.js` | En el detalle, el aviso de stock se actualiza solo cada 30 s mientras la página está a la vista |
| Cintas reutilizables | `public/js/home.js` | El código de la cinta ahora maneja varias, cada una con su botón de pausa |

### Cómo funciona

**Bajas.** `pickPriceDrops` busca productos publicados, con stock y con al menos dos precios en el historial (`"priceHistory.1": { $exists: true }`). A cada uno le aplica `priceDrop`, la misma regla de "Bajó de precio" del catálogo: el precio anterior rigió una semana o más, la baja fue en el último mes y es de al menos 1 %. Ordena de mayor a menor baja y muestra hasta 10. Con cuatro o más pasa como cinta (la duración se calcula en unos 6 s por producto, así va a la misma velocidad tenga 4 o 10); con menos, quedan quietos en una fila que se desliza, para que la cinta no se vea cortada. Sin bajas, la sección no aparece.

**Medios de pago.** Los logos salen de Simple Icons (licencia CC0): se revisó que los SVG solo tengan trazos, se les puso el color de cada marca y se recortó el `viewBox` a cada logo. El de Mastercard se dibujó con sus dos círculos y la intersección, con los colores de la marca, porque la versión de un solo color no se parece al símbolo real. Las placas son blancas en los dos temas, como en cualquier comercio.

**Stock en vivo.** El detalle trae el stock del momento en que se cargó (sin JavaScript queda así). `productStock.js` consulta `/api/products/:pid/stock`, que devuelve solo `{ stock }` con `Cache-Control: no-store` y responde 404 para productos sin publicar. Si el stock cambió:
- actualiza el aviso con los mismos textos y colores que la plantilla;
- ajusta el máximo del selector de cantidad (`stepper.js` ahora lee el máximo en cada clic) y baja la cantidad elegida si quedó por encima;
- si se agota, cambia la compra por "Producto agotado"; si vuelve a haber stock en una página que se cargó agotada, ofrece recargar;
- lo anuncia en una región `role="status"` para lectores de pantalla.

La consulta se pausa con la pestaña oculta y se repite apenas se vuelve a ella. Si falla, el indicador lo dice ("No pudimos actualizar el stock") y reintenta en la próxima vuelta. El punto que late se queda quieto con "reducir movimiento".

### Por qué

El cartel anterior prometía cosas en texto. Ahora cada una se muestra con datos: las bajas son las que cumplen la regla del historial, los medios de pago se ven como en una tienda real y el stock se actualiza solo. La consulta del stock cada 30 s, y solo con la pestaña a la vista, alcanza para un catálogo como este sin cargar el servidor. Un WebSocket sería más inmediato, pero suma una conexión abierta por visitante y otra pieza que mantener.

### Tests

`test/dealsAndStock.test.js`: solo bajas reales (no cuentan un cambio reciente, una suba, un producto sin stock ni un borrador), orden por porcentaje, precio anterior tachado, cinta con copia oculta desde cuatro productos y sección ausente sin bajas; logos presentes y sin contenido activo en los SVG; cuotas en la franja cuando están activas; endpoint de stock (sin caché, 400 con id inválido u operador de Mongo, 404 inexistente o sin publicar) y el detalle con el aviso en vivo.

---

## Modo oscuro en grafito (10/12/2026)

### Qué cambió

| Pieza | Archivo | Antes | Ahora |
|---|---|---|---|
| Fondo y superficies | `public/css/styles.css`, los dos bloques del oscuro | Ciruela `#1c0b19` con superficies hacia el violeta | Grafito frío: fondo `#0f1216`, tarjetas `#181c22` y `#20252c`, bordes `#2a313a` |
| Franja superior, "Armá tu PC", beneficios y pie (`--band`) | `styles.css` | Índigo `#140d4f`, que en oscuro chocaba con el ciruela | Grafito `#0a0c0f`, un paso más oscuro que el fondo y del mismo tono |
| Rótulo de cada categoría | `styles.css` (`--caption-bg`) | Ciruela fijo en los dos temas | Token propio: ciruela en claro y grafito en oscuro |
| Texto de los botones verdes (`--on-accent`) | `styles.css` | Ciruela | En oscuro, el mismo grafito del fondo |
| Fondo de las fotos de producto (`--photo-2`) | `styles.css` | Blanco a un gris con tinte lila del ciruela (`#e7e2ea`) | En oscuro, blanco a gris neutro `#e4e7eb`, para que catálogo, detalle e inicio tengan el mismo tono |
| Barra del navegador en celular | `src/views/layouts/main.handlebars` (`theme-color`) | `#1c0b19` | `#0f1216` |
| Bordes del pie y de beneficios | `styles.css` | Beneficios con borde del mismo color que el relleno; el pie sin borde | `var(--border)`, para que se vea el límite sobre un fondo casi igual |

El acento menta y verde no cambia, y el tema claro tampoco: el pie y las franjas siguen en índigo.

### Por qué

En oscuro convivían dos tonos fuertes (ciruela de fondo e índigo en las franjas) que no combinaban. El grafito es neutro: deja que resalten las fotos de producto y el verde de la marca, y las franjas se diferencian por luminosidad, no por otro color. Se comparó con otras tres opciones (ciruela entera, índigo noche y negro con acento cian) y se eligió esta.

### Contraste

Medido con la fórmula de WCAG: texto principal 13,6:1 o más, texto secundario 6,1:1 o más en todas las superficies, texto de las franjas 8,6:1, texto de los botones verdes 10:1, bordes de campos 3,3:1 o más sobre fondo y tarjetas.

### Tests

`test/theme.test.js` mide los botones contra `--on-accent`, las franjas contra `--band` y el rótulo contra `--caption-bg` de cada tema (antes medía siempre contra el ciruela y el índigo fijos). Además comprueba que el oscuro use el grafito y no repita el ciruela ni el índigo.

---

## Cuadros parejos en el inicio y el catálogo (10/12/2026)

### Qué cambió

| Bloque | Archivo | Antes | Ahora |
|---|---|---|---|
| Categorías | `src/views/index.handlebars`, `public/css/styles.css` | La primera tarjeta (`categories__item--wide`) ocupaba dos columnas en pantallas anchas | Todas las tarjetas tienen el mismo ancho |
| Foto de cada categoría | `styles.css` (`.category-banner__media img`) | `max-height: 160px` sin ancho fijo: una placa de video apaisada se veía de 95 px de alto y un procesador de 150 px | Cuadro fijo de `100% × 130px` con `object-fit: contain`: la foto se centra en el mismo cuadro sea apaisada o cuadrada |
| "Armá tu PC" | `styles.css` (`.promo__media`) | La foto del medio subía 18 px y se agrandaba un 8 %, y las tres se alineaban abajo | Las tres del mismo tamaño y alineadas al centro |
| Tarjetas del catálogo | `styles.css` (`.product-card__media img`) | El cuadro de la foto tenía `aspect-ratio: 4 / 3`, pero una foto alta (un micrófono de pie) lo estiraba: esa tarjeta quedaba con la foto más grande y la marca, el nombre y la ficha más abajo que en las vecinas | La foto va en posición absoluta, ocupa el cuadro y hereda su padding como margen: el cuadro siempre mide 4:3. Vale para el catálogo en grilla y en lista, el inicio y los relacionados |
| Cinta de destacados | `styles.css` (`.marquee-card__media img`) | La foto tomaba su propio alto (60×47 o 60×60) dentro del cuadro de 72 px | Ocupa todo el cuadro con `object-fit: contain` |

### Por qué

Con fotos de proveedores distintas (apaisadas, cuadradas, con más o menos margen blanco), dejar que cada imagen defina su tamaño hace que tarjetas vecinas se vean distintas. Un cuadro fijo con `object-fit: contain` deja todas las tarjetas iguales sin recortar el producto. La tarjeta ancha y la foto escalonada eran decisiones de diseño que, con fotos reales, se leían como un error.

### Cómo se probó

`test/home.test.js` comprueba que la primera categoría ya no lleva la clase ancha y que la foto de las tarjetas de producto no puede agrandar su cuadro. Se midió en el navegador que las tarjetas, las fotos de categoría, las de "Armá tu PC" y las de la cinta tengan el mismo tamaño en 320, 768 y 1280 px, en tema claro y oscuro.

---

## Inicio nuevo, pie de página y botón de arrepentimiento (09/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Destacado que rota | `src/views/index.handlebars`, `public/js/home.js` | Los cinco destacados pasan cada 6 s en la imagen grande, con puntos y botón Pausar |
| Cinta de destacados | `index.handlebars`, `partials/marqueeCard.handlebars` | Los mismos cinco pasan de derecha a izquierda |
| Banner "Armá tu PC" | `src/data/homeBanners.js` | Fotos de una placa de video, un gabinete y un procesador; lleva a procesadores |
| Categorías con filtro | `homeBanners.js`, ruta `/` | Carril de banners que reemplaza la grilla de íconos: cada uno lleva a su categoría y tipo (`/products?category=motherboards&sub=am5`) |
| Aparición al hacer scroll | `home.js` (`data-reveal`) | Las secciones aparecen al entrar en pantalla |
| Brillo del chip | `styles.css` (`chip-shine`) | Un brillo cruza "Bajó de precio" cada pocos segundos |
| Franja de arriba | `layouts/main.handlebars` | Formas de pago y el link al botón de arrepentimiento, en todas las páginas menos el panel |
| Pie de página | `partials/siteFooter.handlebars` | Columnas: el proyecto (GitHub y LinkedIn del autor), productos, ayuda y por qué comprar |
| Volver arriba | `layouts/main.handlebars`, `public/js/app.js` | Botón que aparece después de bajar una pantalla |
| Botón de arrepentimiento | `src/services/withdrawal.service.js`, `POST /api/orders/:oid/arrepentimiento`, `views/withdrawal.handlebars`, `public/js/withdrawal.js` | El cliente elige una compra y recibe un número de trámite en pantalla y por email |
| Términos y garantía | `views/terms.handlebars`, `views/warranty.handlebars` | Páginas `/terminos` y `/garantia` |

### Cómo funciona

1. **Banners:**
   - Una sola agregación agrupa los productos publicados por categoría y tipo. Por cada grupo cuenta los productos y toma la foto del más caro.
   - Cada banner suma sus grupos. Si no tiene productos no se muestra: un banner no lleva a una página vacía.
2. **Destacado y cinta:**
   - Usan los cinco destacados de siempre (el elegido por el administrador y los más vistos).
   - La rotación se frena con el mouse, el foco o al tocar. Se detiene del todo al elegir un punto o con Pausar.
   - La cinta son dos copias de la lista que se desplazan juntas. La copia lleva `aria-hidden` y sus links `tabindex="-1"`: el lector de pantalla y el teclado recorren una sola lista.
3. **Reducir movimiento:**
   - Con `prefers-reduced-motion` el destacado no rota y la cinta queda quieta: se recorre deslizando y la copia se oculta.
   - Las secciones no se animan y el chip no brilla.
   - Sin JavaScript, todo se ve completo y quieto.
4. **Arrepentimiento:**
   - `requestWithdrawal` hace una actualización condicional: la compra tiene que ser propia, estar pendiente o pagada, no tener ya un trámite y ser de los últimos 30 días.
   - Si la compra estaba pendiente, la cancela con `cancelOrder` (la misma cancelación condicional que devuelve el stock una sola vez). Si estaba pagada, queda marcada para el reintegro: se ve en el detalle de la compra y con una marca en el panel de ventas.
   - Después envía el email con el número de trámite (`ARR-` y 8 caracteres). Si el email falla, el pedido igual queda registrado.

### Por qué

- **Banners en vez de íconos:** una foto real de la categoría dice más que un emoji. Llevar a un filtro concreto (AM5, DDR5, SSD M.2) acorta el camino a lo que la persona busca.
- **El botón de arrepentimiento:**
  - La Ley 24.240 (art. 34) da 10 días corridos desde la entrega o la compra para revocar. La Resolución 424/2020 pide un acceso visible desde el inicio y un número de trámite; por eso el link está en la franja de arriba y en el pie.
  - No exige el email confirmado: es un derecho y no puede quedar detrás de un paso extra.
  - La tienda no registra la fecha de entrega, así que acepta compras de los últimos 30 días: alcanza para una entrega tardía razonable sin rechazar pedidos válidos.
- **Doble envío:** la condición "sin trámite previo" va en el mismo `findOneAndUpdate`. Dos envíos a la vez generan un solo trámite, y el segundo responde 409 con el número del primero.
- **Redes del autor y no de la tienda:** la tienda no tiene cuentas propias y linkear perfiles inventados sería engañoso.
- **Contenido honesto:** las páginas legales dicen que es una tienda de demostración y no prometen plazos ni servicios que no existen.

### Tests

- `test/withdrawal.test.js` (7 tests):
  - página pública que pide ingresar;
  - compra pendiente: se cancela, devuelve el stock y manda el email con el trámite;
  - compra pagada: queda marcada y se ve en el detalle y en el panel;
  - doble envío simultáneo: un solo trámite;
  - compra ajena, cancelada, de 31 días (y la de 29 que sí se puede) e id inválido;
  - motivo no textual, largo o con operadores;
  - email que falla.
- `test/home.test.js` (5 tests):
  - cinco destacados con la copia oculta y sin foco;
  - banners con filtro y sin la grilla vieja;
  - franja y pie con sus links y las redes con `rel="noopener noreferrer"`;
  - páginas legales;
  - reglas de "reducir movimiento".

---

## Historial de precios y cuotas sin interés (09/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `priceHistory` | `src/models/product.model.js` | Cada precio del producto con la fecha desde la que rige; el último es el actual. Hasta 60 entradas |
| Reglas del historial | `src/utils/priceHistory.js` | `priceChangeUpdate` (qué agregar cuando cambia el precio), `priceDrop` (la baja que se puede anunciar) y `priceChart` (el gráfico de 90 días) |
| Registro de cambios | `products.route.js`, `catalogImport.js`, `seeders.js` | Alta, edición desde el panel, importación por JSON y seed escriben el historial |
| Chip "Bajó de precio" | `partials/productCard.handlebars`, `productDetail.handlebars` | Precio anterior tachado y porcentaje, en tarjetas y detalle |
| Gráfico de 90 días | `productDetail.handlebars` | SVG escalonado hecho en el servidor, con el más alto, el más bajo y la lista de cambios |
| Ajustes de pago | `src/models/setting.model.js`, `src/services/settings.service.js`, `src/routes/settings.route.js` | Cuotas sin interés (activas o no, 3, 6 o 12) que el administrador cambia desde el panel |
| Formulario de cuotas | `admin.handlebars`, `public/js/admin.js` | Activar, elegir la cantidad y guardar |
| Formas de pago | `productDetail.handlebars` | "Pagá con Mercado Pago: tarjeta, débito o dinero en cuenta" y, si están activas, las cuotas con el valor de cada una |

### Cómo funciona

1. **Registro:** al crear un producto se guarda su precio desde hoy. Al editarlo, si el precio es distinto, se agrega una entrada con la fecha de hoy (`$push` con `$slice: -60`). Si el producto se cargó antes de que existiera el historial, primero se guarda su precio viejo con fecha `updatedAt`. Lo que mande el panel en `priceHistory` se ignora: el historial lo escribe solo el servidor.
2. **Baja que se anuncia** (`priceDrop`): se compara el precio actual con el inmediatamente anterior. Se muestra solo si ese precio anterior rigió 7 días o más, la baja fue en los últimos 30 días y el descuento es de al menos 1 %. Si el último precio del historial no coincide con el precio del producto, no se muestra nada.
3. **Gráfico** (`priceChart`): toma los precios que rigieron en los últimos 90 días (o desde que se cargó el producto, si es más nuevo) y arma un camino de escalones en un `viewBox` de 600 × 180. Deja un margen debajo del precio más bajo para que su tramo no se confunda con el piso. Sin cambios en el período no dibuja nada: dice que el precio no cambió en 90 días (si se sabe) o que todavía no hay cambios registrados.
4. **Cuotas:** las vistas leen los ajustes en cada página, con una copia en memoria de 30 segundos que se renueva al guardar desde el panel. Activas, cada tarjeta dice "6 cuotas sin interés de $X" y el detalle lo destaca. Al pagar, la preferencia de Mercado Pago lleva `payment_methods.installments` con ese máximo.

### Por qué

- **Honestidad del "antes":** un precio tachado que nunca se cobró es engañoso. Exigir una semana al precio anterior evita subir y bajar en el día para mostrar un descuento.
- **Límite conocido de la regla:** subir el precio durante una semana y después "bajarlo" igual mostraría el chip. La regla europea (precio más bajo de los 30 días anteriores) lo evitaría; se puede adoptar más adelante cambiando solo `priceDrop`.
- **Fecha de un producto viejo:** sin historial no se sabe desde cuándo rige su precio. `updatedAt` es la fecha más tardía posible, así que puede acortar cuánto duró un precio, nunca alargarlo. Con eso el chip nunca aparece de más.
- **El historial dentro del producto:** se lee junto con el producto (tarjetas y detalle) sin otra consulta, y con 60 entradas el documento no crece sin límite. Una colección aparte convendría solo con miles de cambios por producto.
- **Gráfico en el servidor:** un SVG de pocas líneas, sin librería y compatible con la política de contenido (`script-src 'self'`). Al estirarse a lo ancho se deforma, así que la línea y el punto usan `vector-effect: non-scaling-stroke`, y el punto es un trazo de largo cero con punta redonda.
- **Cuotas apagadas de fábrica:** que sean sin interés lo define la cuenta de Mercado Pago. La tienda solo las anuncia y limita la cantidad; el panel lo advierte.

### Tests

`test/prices.test.js` (23 tests):
- la regla de la baja con sus bordes (7 días justos, 30 días justos, subidas, menos de 1 %, dos bajas seguidas, historial desincronizado);
- el registro desde el panel, la importación y un producto viejo;
- que el historial no se pueda mandar desde afuera y que solo el administrador cambie precios;
- el gráfico (sin cambios, estable conocido, escalones, producto nuevo);
- el chip y el gráfico en las páginas;
- las cuotas: solo el administrador, datos inválidos y operadores rechazados, visibles al activarlas y el límite en la preferencia de Mercado Pago.

---

## Ayuda sin error al cargar (04/12/2026)

### Qué cambió

`openFromHash` en `public/js/faq.js` busca la pregunta del enlace (`/ayuda#garantia`) solo si la dirección tiene `#`.

### Por qué

Con `location.hash && document.getElementById(...)`, una dirección sin `#` dejaba `target` en un texto vacío, y `""?.matches(...)` falla: `?.` solo frena ante `null` o `undefined`. Cada visita a `/ayuda` tiraba un error en la consola. La página seguía andando porque el error cortaba el script después de armar el buscador, pero un error así tapa los que sí importan.

### Tests

`e2e/ayuda.spec.js` (escritorio y celular): `/ayuda` carga sin errores de JavaScript y sin preguntas abiertas, y `/ayuda#stock-reservado` abre esa pregunta. Con el código anterior falla con el mismo error.

---

## Catálogo de hardware: 42 productos con foto y ficha (04/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| 42 productos | `src/data/hardware.js` | Tres por categoría, con todos los tipos cubiertos (sockets AMD e Intel, DDR3/4/5, SSD M.2 y SATA, disco rígido, fuentes modulares, semi y no modulares, etc.) |
| Fotos | `public/image/productos/` | La foto oficial de cada producto, tomada de la página del fabricante; 2,7 MB en total |
| Catálogo inicial | `src/data/products.js` | Suma el hardware a los periféricos que ya estaban; lo usan el seed y el modo de desarrollo |
| Fotos sobre el marco | `public/css/styles.css` | `mix-blend-mode: multiply` en las fotos de tarjeta, detalle, carrito e inicio |

### Cómo se armó

1. Se eligieron modelos que se venden en Argentina, con marcas de la lista de cada categoría, sin repetir los del JSON de ejemplo (`docs/catalogo-ejemplo.json`), para que los títulos no choquen si se importa.
2. La foto sale de la página oficial de cada marca: de los datos del producto (JSON-LD) o de la galería, pidiendo una versión de hasta 800 px cuando el servidor lo permite. Las que venían de 1 a 8 MB se achicaron a 800 px sobre fondo blanco (JPEG). No se usaron tiendas que bloquean el acceso automático ni páginas que piden verificar que uno es humano.
3. Cuando la foto no correspondía al producto, se cambió el modelo o la foto. Por ejemplo, la foto del disco Seagate decía 24 TB y se usó un WD Blue de 2 TB; la del NV3 dice 500 GB y se cargó el de 500 GB.
4. La ficha lleva solo los datos confirmados en la página del fabricante. Un dato sin confirmar queda vacío: la ficha no muestra la fila y los filtros no lo cuentan (ver "Por qué").

### Por qué

- **Vacío, no "N/A":** un "N/A" en un campo numérico o de lista cerrada haría que el servidor rechace la ficha, y en un filtro aparecería como una opción más. Vacío es "no informado".
- **Fotos en el repositorio:** Render borra los archivos subidos en cada deploy; lo que está en `public/image` viaja con el código. Enlazar la foto del fabricante dependería de un servidor ajeno que puede cambiarla o bloquearla.
- **El blanco se funde con el marco:** el marco de las fotos es claro en los dos temas, así que con `multiply` el fondo blanco de un JPEG desaparece sobre él y no se ve un recuadro. Las fotos con fondo transparente se ven igual.
- **Precios de referencia:** son aproximados, en pesos, para que el catálogo se vea completo; se revisan desde el panel antes de vender.

### Cómo llega a producción

`npm run seed` carga el catálogo inicial en Atlas por código: agrega los productos que no existen y en los que ya existen solo completa marca, tipo, modelo, garantía y ficha. No borra nada ni pisa precio, stock o estado.

### Tests

`test/catalog.test.js`: cada producto del catálogo inicial cumple la ficha de su categoría, tiene su foto en `public/image`, código y título únicos, y hay tres productos o más por categoría.

---

## Mongoose 9.12.3: operadores internos rechazados por sanitizeFilter (04/12/2026)

### Qué cambió

- `mongoose` pasó de 9.11.4 a 9.12.3, fijada en `package.json`. Con ella se actualizaron el driver `mongodb` (7.7.0 → 7.8.0) y `sift` (17.1.3 → 17.1.4).

### Por qué

- Dos avisos de severidad alta para Mongoose 9.0.0 a 9.12.1: [GHSA-25v4-hrwm-qj9f](https://github.com/advisories/GHSA-25v4-hrwm-qj9f) (operadores internos de MongoDB en la raíz de un filtro, como `$_internalSchemaXor`, pasaban `sanitizeFilter`) y [GHSA-xfcm-rmv3-crmq](https://github.com/advisories/GHSA-xfcm-rmv3-crmq) (`sanitizeProjection` dejaba incluir campos con `select: false`).
- La tienda se protege de la inyección NoSQL con `mongoose.set("sanitizeFilter", true)` en `src/app.js`, así que el primero apuntaba justo a esa defensa. Las entradas además se convierten a texto antes de llegar a un filtro, pero la protección no puede depender de una sola capa.
- Se eligió 9.12.3 y no 9.13.x: corrige los dos avisos sin cambiar de versión menor, y tenía 14 días publicada (las versiones de menos de una semana se evitan). La auditoría de producción queda en 0.

### Tests

`test/security.test.js`: un filtro con `$_internalSchemaXor` o `$where` en la raíz se rechaza con "not allowed with sanitizeFilter", además del test que ya había sobre operadores dentro de un campo.

---

## Avisos sin apilarse y sin aviso de tema (02/12/2026)

### Qué cambió

- `toast` en `public/js/app.js` muestra como mucho tres avisos (`MAX_TOASTS`): el más viejo deja lugar al nuevo. Un aviso igual a uno que ya está a la vista lo reemplaza y vuelve a contar su tiempo, en lugar de sumarse.
- Cambiar el tema ya no muestra "Tema oscuro activado" ni "Tema claro activado".

### Por qué

- Cada toque al botón de tema sumaba un aviso de cuatro segundos. Varios toques seguidos apilaban la columna de avisos hasta salirse de la pantalla, sobre todo en celular.
- El aviso no informaba nada nuevo: el cambio se ve en toda la página y el botón cambia de ícono y de etiqueta (que es lo que anuncia un lector de pantalla).
- El límite protege también al resto de los avisos (por ejemplo, tocar varias veces "Agregar al carrito"), no solo al del tema.

### Tests

`e2e/avisos.spec.js` (escritorio y celular): seis cambios de tema seguidos no dejan ningún aviso, contado en el momento; y con cuatro avisos repetidos y cinco distintos quedan a la vista solo los tres más nuevos. Los dos tests fallan con el código anterior.

---

## Catálogo completo: todas las categorías, sockets AMD e Intel y componentes nuevos (02/12/2026)

### Qué cambió

| Pieza | Archivo | Qué hace ahora |
|---|---|---|
| Barra lateral | `buildSidebar` en `src/routes/views.route.js`, `src/views/home.handlebars` | Muestra todas las categorías del catálogo, agrupadas en Componentes, Periféricos y Monitores, con todos sus tipos aunque no tengan productos. Solo nombres: sin íconos ni flechas |
| Link de tipo o marca | `src/views/partials/sideLink.handlebars` | Un solo marcado para tipos y marcas; el conteo aparece solo si hay productos |
| Sockets | `SOCKETS` y `SOCKET_GROUPS` en `public/js/catalogSchema.js` | AMD AM5, AM4, AM3+ y AM3; Intel LGA1851, LGA1700, LGA1200 y LGA1151. Son el tipo de los procesadores y de las motherboards |
| `subcategoryGroups` | mismo archivo | Una categoría puede agrupar sus tipos; la barra los muestra bajo cada grupo (AMD, Intel) sin repetir la marca |
| Categorías nuevas | mismo archivo | Almacenamiento (SSD M.2, SSD SATA, discos rígidos), Fuentes (modulares, semi modulares, no modulares) y Refrigeración (coolers de aire, watercooling, ventiladores), con marcas y ficha técnica |
| DDR3 | mismo archivo | Tipo de memoria y de RAM, porque AM3 y AM3+ la usan |
| Categoría vacía | `categoryEmpty` en la ruta y la vista | "Todavía no hay productos en Fuentes" en vez de "No encontramos productos" |
| Catálogo de ejemplo | `docs/catalogo-ejemplo.json` | Los procesadores usan el socket como tipo y la línea (Ryzen 7, Core i5) en la ficha |

### Cómo funciona

1. `buildSidebar` recorre los grupos de `GROUPS` en orden (los componentes primero) y, dentro de cada uno, las categorías del esquema. Ya no descarta las que no tienen productos.
2. Cada categoría arma sus tipos desde `subcategories`. Si declara `subcategoryGroups`, los tipos se agrupan y dentro del grupo se quita el prefijo de la marca ("AMD AM5" se lee "AM5" bajo "AMD"). En la tarjeta y en el formulario del administrador sigue el nombre completo.
3. Las marcas solo aparecen si tienen productos: cada categoría tiene diez o más y la lista completa taparía lo importante.
4. Los conteos son los de antes (filtrados en la categoría elegida, totales en las otras). Un tipo o una categoría en cero se ve sin número.
5. El formulario del administrador y la importación leen el mismo esquema, así que ya ofrecen las categorías y los sockets nuevos sin cambios propios.

### Por qué

- **Mostrar lo que vende la tienda, no solo lo cargado:** una barra con cuatro categorías hace pensar que la tienda es chica. Con el catálogo completo, quien busca una fuente o un SSD sabe que es el lugar, y el aviso de categoría vacía es honesto sobre qué falta.
- **El socket como tipo del procesador:** antes un procesador tenía "Intel Core" o "AMD Ryzen" como tipo y el socket en la ficha, mientras la motherboard tenía el socket como tipo. Con la misma clave en los dos, elegir "AM4" en procesadores o en motherboards muestra piezas que encajan. "AMD Ryzen" además no servía para un FX de AM3. La marca (AMD o Intel) sigue siendo la marca, y la línea (Ryzen 7, Core i5) pasó a la ficha.
- **Desde AM3 y LGA1151:** es el rango de plataformas que la tienda ofrece. Los sockets más nuevos van primero porque son los más buscados.
- **Sin íconos en la barra:** con catorce categorías, los emojis y las flechas que giraban sumaban ruido. La categoría abierta se distingue por el color, y el panel de celular conserva una flecha fija para que se note que se abre.
- **Datos existentes:** antes del cambio no había procesadores publicados en producción. Un procesador cargado con el tipo viejo seguiría mostrándose, pero al editarlo hay que elegir el socket.

### Tests

- `test/catalog.test.js`: los ocho sockets y sus grupos en procesadores y motherboards; los tipos viejos y los sockets anteriores se rechazan; el socket ya no va en la ficha; DDR3; las fichas de almacenamiento, fuentes y refrigeración; la barra con todas las categorías, agrupadas, sin íconos y sin conteo en las vacías; el aviso de categoría vacía; AMD e Intel con sus sockets en orden.
- `test/filters.test.js`: un tipo sin coincidencias sigue en la lista, sin número.

---

## Test de punta a punta del recorrido de compra (02/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `@playwright/test` 1.65.1 (exacta, solo desarrollo) | `package.json` | Manejar un navegador real desde los tests |
| Servidor de prueba | `scripts/e2e-server.js` | La tienda sobre MongoDB en memoria, con Mercado Pago y emails de prueba |
| Configuración | `playwright.config.js` | Chromium de escritorio y de celular (Pixel 7), contraseña del administrador generada en cada corrida |
| Tests | `e2e/checkout.spec.js` | El recorrido completo y el caso del email sin confirmar |
| `npm run test:e2e` | `package.json` | Correrlos |
| Job "Punta a punta" | `.github/workflows/tests.yml` | Correrlos en cada PR, con el navegador en caché y el reporte como artefacto si falla |

### Cómo funciona

1. **`playwright.config.js`** genera la contraseña del administrador de prueba y levanta `scripts/e2e-server.js` en el puerto 8099. Espera a que `/api/health` responda y corre los tests en dos proyectos: escritorio y celular.
2. **`scripts/e2e-server.js`:**
   - Crea la base en memoria, carga los productos de ejemplo y el administrador.
   - Reemplaza `mailer.send` por una lista en memoria, que se lee en `GET /__e2e/emails?to=`.
   - Reemplaza las dos funciones de `mercadoPago`: `createPreference` devuelve una página local de "pago", y `getPayment` responde aprobado por el total de la preferencia.
   - Monta la app real detrás de esas rutas. Las rutas `/__e2e/*` existen solo en este archivo: `src/app.js`, que es lo que corre en producción, no las tiene.
3. **El test principal**, paso por paso:
   1. registro desde el formulario;
   2. el aviso pide confirmar el email; el link se lee del email guardado y se confirma con el botón;
   3. un producto con stock al carrito, y el contador del carrito en 1;
   4. checkout, "Pagar con Mercado Pago" y "Pagar" en la página de prueba;
   5. la vuelta a la tienda muestra la compra pagada, el stock bajó una unidad y el carrito quedó vacío;
   6. llegó el email "Compra TG-… confirmada" con el producto y el medio de pago;
   7. "Mis compras" la muestra pagada;
   8. el administrador la encuentra en Ventas, con el cliente, el estado y el medio de pago.
4. **El segundo test:** una cuenta sin confirmar llena el carrito y en el checkout ve el aviso en lugar del botón de pago. No se crea ninguna compra ni se reserva stock.

### Por qué

- **Un recorrido, no una pantalla:** los tests de Mocha ya prueban cada ruta por separado. Este prueba que las piezas encajan en un navegador real (formularios, redirecciones, cookies, el JavaScript de cada página). Son las fallas que los tests de la API no ven.
- **Mercado Pago y Brevo de prueba, la tienda real:**
  - el código que corre es el de producción, con los mismos controles: el monto del pago tiene que coincidir con la compra y la transición a "pagada" es condicional;
  - solo se reemplaza lo que sale a internet, para que el test no dependa de la red ni gaste cuentas de prueba.
- **Comprobado que falla:** con el pago de prueba devolviendo "rechazado", el test se frena en "Mercado Pago aprobó el pago.".
- **Sin reintentos y con un solo worker:** si el test falla a veces hay que arreglarlo, no esconderlo. Todos comparten un servidor y una base; cada test usa su propia cuenta.
- **Versión 1.65.1 y no la 1.65.2:** la 1.65.2 se publicó el día anterior.
  - La 1.65.1 tiene casi tres semanas, sin vulnerabilidades conocidas en OSV y sin scripts de instalación.
  - El navegador se descarga aparte con `npx playwright install chromium`.
- **El job de CI no es obligatorio todavía:** primero hay que ver que sea estable en GitHub. Después se puede sumar al ruleset de `main`.

### Tests

`e2e/checkout.spec.js`: 2 tests × 2 proyectos (escritorio y celular), unos 21 segundos en total.

---

## Catálogo con barra lateral, tarjetas nuevas y vista en lista (02/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Barra lateral | `src/views/home.handlebars` (vista de `/products`) | Todas las categorías con productos; cada una se despliega en "Ver todo", sus tipos y sus marcas, con cuántos productos hay en cada uno |
| `getCatalogTree` y `buildSidebar` | `src/routes/views.route.js` | Cuentan productos por categoría, tipo y marca en una sola agregación y arman los links de la barra |
| `offerable` en las facetas | `src/utils/catalogFilters.js` | `catalogFacets` devuelve todas las dimensiones y marca cuáles vale la pena ofrecer como selector |
| Tarjeta de producto | `src/views/partials/productCard.handlebars` | Marca, título en dos líneas, tipo y garantía, precio grande y botón "Agregar al carrito" a lo ancho |
| Grilla o lista | `public/js/filters.js`, `public/js/theme.js` | Botones Grilla/Lista; la elección se guarda (`tienda-vista`) y se aplica antes de pintar |
| Helpers `or` y `and` | `src/utils/handlebars.js` | Condiciones de las plantillas (meta de la tarjeta, panel activo) |
| Estilos | `public/css/styles.css`, sección "Catálogo" | Barra fija en escritorio, panel plegable en celular, lista a lo ancho, grilla de dos columnas en celular |

Los chips de categorías de arriba del catálogo se quitaron: la barra lateral los reemplaza. Los selectores de tipo y marca también pasaron a la barra; los filtros de la ficha técnica (conexión, switches, etc.) siguen como selectores, debajo de las categorías.

### Cómo funciona

1. `/products` pide en paralelo la página de productos, el árbol del catálogo (`getCatalogTree`: un `$group` por categoría, tipo y marca sobre los productos activos) y las facetas de la categoría elegida.
2. `buildSidebar` recorre las categorías del esquema (`catalogSchema.js`) en su orden y deja solo las que tienen productos, salvo la elegida, que se muestra aunque esté vacía.
3. Los conteos de la categoría elegida salen de las facetas, así que respetan la búsqueda, el stock y los demás filtros. Las otras categorías muestran su total.
4. Los links:
   - en la categoría elegida, tocar un tipo o una marca lo aplica conservando lo demás; tocar el que ya está aplicado lo quita (`aria-current="true"` y un texto para lectores de pantalla que lo avisa);
   - en otra categoría, el link arranca limpio: los filtros de la ficha de una categoría no tienen sentido en otra.
5. El tipo y la marca elegidos viajan como campos ocultos del formulario, así una búsqueda o un cambio de orden no los pierde. Los selectores de la ficha están en la barra pero pertenecen al mismo formulario (`form="catalog-form"`).
6. En pantallas de 900 px o menos la barra es un `<details>` "Categorías y filtros": arranca plegado para que se vean los productos, salvo que haya una categoría o un filtro elegido. Sin JavaScript queda abierto.
7. El botón Grilla/Lista está oculto sin JavaScript (sin él, la grilla). Al elegir pone `data-view="list"` en `<html>` y lo guarda; `theme.js`, que ya corre en el `<head>` antes del CSS, lo aplica en la página siguiente sin parpadeo.

### Por qué

- **Recorrer antes que buscar:** quien entra a mirar no siempre sabe qué escribir. La barra muestra qué hay (y cuánto) por categoría, tipo y marca, que es como se piensa una compra de periféricos.
- **Conteos honestos:** un número que no coincide con lo que aparece al tocar hace desconfiar. Por eso la categoría elegida cuenta con los mismos filtros que la grilla. Antes, una dimensión con una sola opción se descartaba y la barra caía en el conteo global; `offerable` separa "mostrar en la barra" de "ofrecer como selector".
- **Links en vez de selectores para tipo y marca:** son pocas opciones, se ven todas de una vez, se abren en otra pestaña y funcionan sin JavaScript.
- **Una sola agregación para el árbol:** un `$group` por las tres claves en vez de una consulta por categoría.
- **La lista es la misma tarjeta:** un solo partial para grilla, lista, inicio y relacionados; la lista solo cambia el CSS. No hay dos marcados que mantener.
- **Accesibilidad:** el botón de cada tarjeta se llama "Agregar al carrito: nombre del producto", que contiene el texto visible y distingue un botón de otro; el agotado queda deshabilitado y lo dice. Los toques miden 44 px en la barra y 36 px o más en sus links.
- **Celular:** grilla de dos columnas con tarjetas compactas. Debajo de 375 px el botón dice solo "Agregar" para que entre; el nombre completo sigue en su etiqueta.

### Tests

- `test/catalogView.test.js` (4 tests): la tarjeta con su marca, tipo y garantía, y el nombre escapado; el botón deshabilitado sin stock; el selector de vista y su aplicación en `theme.js`; el panel lateral con todas las categorías.
- `test/filters.test.js`: los conteos de la barra sin contar el propio filtro; tocar una marca aplicada la quita y conserva tipo y orden; los campos ocultos; los conteos respetan la búsqueda; cambiar de categoría arranca sin los filtros de la anterior.
- `test/catalog.test.js`: la barra solo muestra categorías con productos, salvo la elegida.

---

## Paleta nueva, modo claro y modo oscuro (01/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Paleta de la tienda | `:root` en `public/css/styles.css` | Ciruela `#1c0b19`, índigo `#140d4f`, teal `#4ea699`, verde `#2dd881` y menta `#6fedb7` ([coolors](https://coolors.co/1c0b19-140d4f-4ea699-2dd881-6fedb7)) |
| Tema claro y tema oscuro | `:root`, `@media (prefers-color-scheme: dark)`, `:root[data-theme="dark"]` | Mismas variables con valores para cada tema |
| `theme.js` | `public/js/theme.js`, cargado en el `<head>` | Aplica el tema guardado antes del primer pintado |
| Botón de tema | `src/views/layouts/main.handlebars`, `public/js/app.js` | Alterna claro y oscuro, recuerda la elección (`tienda-tema`) y actualiza la barra del navegador |
| Favicon | `public/favicon.svg` | Verde a menta con el control ciruela |
| Pregunta frecuente | `src/data/faq.js` | "¿Puedo usar la tienda en modo claro?" |

### Cómo se usa la paleta

- **Rellenos** (botón principal, contador del carrito, chips y página activos, burbuja del asistente, mensajes propios del asistente): degradado verde → menta con texto ciruela. Es igual en los dos temas, para que la marca se reconozca en cualquiera.
- **Oscuro:**
  - fondo ciruela;
  - superficies que suben hacia el violeta;
  - campos y encabezados de tabla en un índigo apagado;
  - menta para los hovers y la marca, y verde para precios y links.
- **Claro:**
  - blanco roto con un toque ciruela, sin blanco puro en grandes superficies;
  - texto ciruela.
  - El verde y la menta como texto no llegan al contraste sobre fondo claro (1,3 a 1,9 a 1), así que para hovers, precios y links se usan tonos oscuros derivados: `#1f6f63` (teal oscuro) y `#11703f` (verde oscuro).
- **Índigo:** banda de beneficios del inicio, con texto claro en los dos temas.
- **Fotos de producto:** centro blanco, como las fotos, con borde lila suave. Así una foto con fondo blanco no queda recortada en ninguno de los dos temas.
- **Teal:** el halo del producto destacado y el resplandor del fondo de la página.

### Cómo funciona

Es el mismo mecanismo que en la biblioteca:
- sin elección guardada manda el sistema;
- el botón pone `data-theme` en `<html>` y lo guarda;
- `theme.js` lo aplica antes de pintar;
- las variantes suaves (badges, avisos, errores) se derivan con `color-mix` del color del tema activo.

Los 70 colores que estaban escritos a mano pasaron a variables.

### Por qué

- **El oscuro sigue siendo la cara de la tienda:** quien tiene el dispositivo en oscuro la ve como siempre, con la paleta nueva. El claro existe para quien lo prefiere o lo elige con el botón.
- **Medido, no estimado:** 26 combinaciones por tema pasan 4,5 a 1 para texto y 3 a 1 para bordes de campos y foco. El foco es menta en oscuro (13 a 1) e índigo en claro (15,6 a 1). Lo comprueba un test, y otro falla si alguien vuelve a escribir un color fuera de las variables.

### Tests

`test/theme.test.js` (6 tests):
- el contraste de cada tema;
- la paleta elegida;
- los dos bloques del oscuro iguales;
- ningún color escrito a mano;
- `theme.js` antes del CSS en todas las páginas y el botón presente.

---

## Versiones fijadas de glob y minimatch (01/12/2026)

### Qué cambió

`package.json` suma un bloque `overrides` que fija las dependencias internas de `express-handlebars`:

| Paquete | Antes | Ahora | Publicada |
|---|---|---|---|
| `glob` | 14.0.x | 14.0.6 | 12/11/2026 |
| `minimatch` | 11.0.x | 11.0.9 | 16/11/2026 |
| `brace-expansion` | 5.0.12 | 5.0.12 | 14/09/2026 |

Las otras librerías que usan `glob` o `minimatch` (por ejemplo `mocha` o `swagger-jsdoc`) no cambian: el bloque solo aplica dentro de `express-handlebars`.

### Por qué

- **La alerta:** `npm audit` marcó una vulnerabilidad alta en `minimatch` (GHSA-cf2h-pxjq-68xw, compilación cuadrática con patrones largos, corregida en 11.0.7). También marcó dos medias de `minimatch` (GHSA-c859-jr93-m5j4 y GHSA-hqmv-qgp3-jx75, corregidas en 11.0.8) y una media de `glob` (GHSA-qxr8-q827-836c, corregida en 14.0.6).
- **El riesgo real era bajo:** `express-handlebars` usa estas librerías con las rutas de las plantillas que configura el servidor, no con texto de los visitantes. Pero la CI corre `npm audit` y bloquea cualquier cambio con una vulnerabilidad alta en producción, y eso es lo correcto.
- **Por qué fijar y no `npm audit fix`:** `npm audit fix` instalaba `minimatch` 11.0.10 y `glob` 14.0.7, publicadas uno y dos días antes. Las versiones fijadas corrigen las cuatro alertas y tienen más de dos semanas, lo que reduce el riesgo de instalar una versión comprometida recién publicada. `brace-expansion` queda en 5.0.12 por el mismo motivo: `minimatch` 11.0.9 acepta esa versión y la alternativa era de un día antes.

### Cuándo quitarlo

Cuando `express-handlebars` publique una versión que ya traiga `glob` 14.0.6 o más nuevo, se borra el bloque `overrides` y se vuelve a correr `npm install` y `npm audit`. Mientras esté, `npm` no sube esas tres versiones solo.

---

## Email de compra confirmada (01/12/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `sendOrderPaidEmail` | `src/utils/orderEmails.js` | Email con el número de compra, los productos, el total, el medio de pago y el link a la compra |
| Envío al pasar a "pagada" | `applyPayment` en `src/services/payments.service.js` | Dispara el email una sola vez |
| `methodLabel` | `src/utils/paymentMethods.js` | Nombre del medio de pago, compartido con el panel de ventas |

### Cómo funciona

1. `applyPayment`, que usan la vuelta del comprador y el webhook, ya hacía la transición a "pagada" con un `updateOne` condicionado a `status: "pendiente"`.
2. Si ese `updateOne` cambió la orden (`modifiedCount === 1`) y el pago se aprobó, se lee la orden actualizada y sale el email, sin esperar: la respuesta al comprador o a Mercado Pago no se demora.
3. El email arma el detalle con la **orden guardada**:
   - título, cantidad y precio de cada línea, y el total;
   - la fecha en hora de Argentina y el medio de pago con su número;
   - el link `APP_URL/orders/:id`.
   Todo el texto que viene de la base va escapado en el HTML.

### Por qué

- **Atado a la transición y no a "se recibió un pago aprobado":** Mercado Pago puede avisar varias veces, y el comprador puede volver después del webhook. La transición condicional ocurre una sola vez, así que el email también, sin guardar un campo extra.
- **Un pago aprobado para una compra vencida** no revive la compra (el stock pudo venderse) y por eso tampoco envía el email de confirmación: queda para reintegrar (ver "Varios pagos para una misma compra").
- **Si el email falla, la compra queda pagada igual.** El email confirma; no es parte del pago.
- **De paso:** el test de "olvidé mi contraseña" usaba la palabra `"corta"` como contraseña débil y ggshield la marcaba (ignorada en el panel de GitGuardian). Ahora es un texto generado.

### Tests

`test/orderEmail.test.js` (6 tests):
- el detalle de la compra guardada y el link;
- una sola vez con la vuelta, el webhook y avisos repetidos o simultáneos;
- nada con un pago rechazado o en proceso, y sí con la aprobación posterior;
- nada con una compra vencida que se paga tarde;
- la compra queda pagada aunque falle el email;
- el nombre del producto va escapado.

---

## Panel de ventas (30/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Página `/admin/ventas` | `src/views/adminSales.handlebars`, ruta en `src/routes/views.route.js` | Resumen del período, lo más vendido y las compras de todos los clientes |
| `readSalesFilters`, `salesReport`, `startOfTodayAR`, `methodLabel` | `src/services/sales.service.js` | Filtros validados, el resumen con una agregación y el listado paginado |
| Navegación "Productos / Ventas" | `src/views/partials/adminNav.handlebars` | Arriba del panel y de Ventas |
| Índice `{ createdAt: -1 }` | `src/models/order.model.js` | El listado de un período sin filtro de estado |

### Cómo funciona

1. **Filtros** (`readSalesFilters`):
   - período `hoy`, `7d`, `30d` (por defecto) o `todo`;
   - estado `pagada`, `pendiente`, `cancelada` o `demo` (las compras anteriores a los pagos, sin estado);
   - búsqueda de hasta 60 caracteres y página.
   Un valor que no está en la lista, o que no es texto, se ignora.
2. **"Hoy"** empieza a las 00:00 de Argentina. Argentina no tiene horario de verano, así que es UTC-3 fijo, aunque el servidor de Render corra en UTC.
3. **Resumen** (una sola agregación con `$facet` sobre las compras del período, sin el filtro de estado ni la búsqueda, para que sea la foto de la tienda):
   - ingresos y cantidad de las compras **pagadas**, ticket promedio y unidades vendidas;
   - pendientes y canceladas;
   - los 5 productos más vendidos por unidades pagadas, con el título guardado en la compra.
4. **Listado:** el período, el estado y la búsqueda se combinan.
   - La búsqueda mira el número de compra y, en los usuarios, el email, el nombre y el apellido (hasta 200 cuentas), siempre con el texto escapado para la expresión regular.
   - De a 25 compras, de la más nueva a la más vieja. Una página que no existe muestra la última.
   - Cada compra muestra cliente, unidades, total, estado (las mismas etiquetas de "Mis compras") y el medio de pago con su número. Enlaza al detalle, que un administrador ya podía abrir.
   - Una compra de una cuenta borrada se sigue viendo como "Cuenta borrada".

### Por qué

- **Solo lo pagado es ingreso:** una compra pendiente puede vencer y una cancelada devolvió el stock. Sumarlas inflaría la cifra.
- **El resumen ignora el filtro de estado:** filtrar la tabla por "pendientes" no tiene que cambiar los ingresos del período.
- **La fecha y los productos salen de la compra guardada:** si un producto cambia de nombre o se borra, la venta se sigue viendo como se hizo.
- **Permisos y entradas:**
  - la página usa `requireAdmin`;
  - los operadores de Mongo los arma el servidor con `mongoose.trusted`;
  - un `q[$ne]` en la URL llega como objeto y se descarta.
- **Una página aparte con navegación, y no más bloques en la de productos:** el panel de productos ya es largo, y así cada sección tiene su URL para guardarla o compartirla con filtros.

### Tests

`test/sales.test.js` (12 tests):
- **Permisos:** login para quien no tiene sesión, 403 para un cliente; la navegación en las dos páginas.
- **Resumen:** solo lo pagado cuenta como ingreso; las compras fuera del período no entran; lo más vendido ignora lo no pagado; los bordes de "hoy" en Argentina.
- **Filtros y búsqueda:** por estado (incluida la demostración); por número, email y nombre; filtros inválidos, operadores `$` y caracteres especiales.
- **Listado:** datos escapados y medio de pago; cuenta borrada; paginación con los filtros en los links; el detalle de una compra ajena.

---

## Confirmar el email al registrarse (30/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Campo `emailVerified` | `src/models/user.model.js` | `false` en las cuentas nuevas hasta abrir el link; las anteriores no lo tienen y cuentan como confirmadas |
| Colección `EmailVerification` | `src/models/emailVerification.model.js` | Links pendientes: usuario, **hash** del token y vencimiento (MongoDB borra los vencidos) |
| `sendVerificationEmail`, `findValidVerification`, `confirmEmail`, `markEmailVerified`, `isEmailVerified` | `src/utils/emailVerification.js` | Link de un solo uso que vence a las 48 horas |
| `POST /api/sessions/verify` y `POST /api/sessions/verify/resend` | `src/routes/sessions.route.js` | Confirmar con el token del link, y pedir otro con la sesión iniciada (`verifyResendLimiter`: 3 por hora) |
| `requireVerifiedEmail` | `src/middlewares/auth.middleware.js` | Frena `POST /api/orders` (comprar, que reserva el stock) y `POST /api/orders/:oid/pay` con 403 y `code: "EMAIL_NOT_VERIFIED"` |
| Página `/verificar` | `src/views/verify.handlebars`, `public/js/recover.js` | El botón "Confirmar mi email" |
| Aviso en todas las páginas | `src/views/layouts/main.handlebars`, `public/js/app.js` | "Confirma tu email…" con el botón "Reenviar email" |
| Checkout y Mi perfil | `checkout.handlebars`, `profile.handlebars` | En lugar de "Pagar con Mercado Pago", el aviso y "Reenviar email"; "Sin confirmar" o "Email confirmado" en Mi perfil |
| Pregunta frecuente | `src/data/faq.js` | "¿Por qué tengo que confirmar mi email?" |

### Cómo funciona

1. **Registro.** La cuenta nace con `emailVerified: false`, la sesión iniciada y su carrito. Después de responder, `sendVerificationEmail`:
   - borra los links anteriores;
   - guarda el SHA-256 de 32 bytes aleatorios con vencimiento a las 48 horas;
   - envía el link `APP_URL/verificar?token=…`.
2. **Mientras falta.**
   - `attachUser` ya leía la cuenta de la base en cada pedido; ahora también trae `emailVerified` y deja `needsVerification` para las vistas.
   - Se puede mirar productos, usar el asistente y armar el carrito: el carrito queda guardado.
   - Comprar y pagar responden 403. Como no se crea la orden, **no se reserva stock** de una cuenta que no confirmó.
3. **El link.**
   - `GET /verificar` no confirma nada: muestra el email de la cuenta y el botón.
   - El botón hace `POST /api/sessions/verify`. `confirmEmail` consume el token con `findOneAndDelete` y marca la cuenta.
   - No hace falta tener la sesión iniciada.
   - Un link usado, vencido o inventado muestra el error y, con sesión, el botón para pedir otro.
4. **Reenviar.** Con sesión y el email sin confirmar, manda un link nuevo y el anterior deja de servir. Con el email confirmado no envía nada.
5. **Recuperar la contraseña también confirma:** el link de "olvidé mi contraseña" llega al mismo email.

### Por qué

- **Frenar solo el pago:** quien recién se registra puede mirar y armar el carrito enseguida. Comprar reserva stock que deja de estar disponible para los demás, y ahí sí hace falta saber que el email es real para escribirle sobre su compra.
- **Las cuentas viejas no se tocan:** el campo no tiene valor por defecto y solo `false` cuenta como "sin confirmar". Nadie que ya compraba queda bloqueado y no hace falta migrar datos.
- **Un botón y no confirmar al abrir el link:** algunos programas de correo y antivirus abren los links para revisarlos, y ninguna ruta `GET` cambia datos, que es lo que hace seguro a `SameSite=Lax`.
- **Mismo diseño que "olvidé mi contraseña":**
  - token aleatorio, solo el hash y TTL;
  - el link se arma con `APP_URL`, nunca con el encabezado `Host`;
  - `Referrer-Policy: no-referrer` en la página del link.
- **Los tests nunca envían emails:** `mailer.send` no hace nada en los tests, aunque el entorno tenga la clave de Brevo; los que necesitan ver el email lo reemplazan.

### Tests

`test/emailVerification.test.js` (17 tests):
- **Registro:** cuenta sin confirmar con link y solo el hash; si el email falla, la cuenta se crea igual; `emailVerified` desde el formulario se ignora.
- **Qué frena:** sin confirmar arma el carrito pero no compra ni paga, y el stock no se reserva; las cuentas viejas compran; el aviso, el checkout y Mi perfil.
- **El link:**
  - abrirlo no confirma y la página va con `no-referrer`;
  - confirmar sin sesión deja comprar y el link no sirve dos veces;
  - de dos confirmaciones simultáneas sirve una;
  - se rechazan links vencidos, inventados o con operadores `$`;
  - el reset de contraseña también confirma.
- **Reenviar:** pide sesión; el link nuevo invalida el anterior; con el email confirmado no envía; límite de 3.
- **Ayuda y Mi perfil:** la pregunta frecuente existe; Mi perfil no deja marcarse como confirmado.

---

## Mi perfil (30/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Página `/perfil` | `src/views/profile.handlebars`, ruta en `src/routes/views.route.js` | Datos (nombre y apellido) y cambio de contraseña, lado a lado en pantallas anchas |
| `PUT /api/sessions/profile` | `src/routes/sessions.route.js` | Cambiar nombre y apellido |
| `PUT /api/sessions/password` y `passwordChangeLimiter` | mismo archivo | Cambiar la contraseña pidiendo la actual, con límite de intentos |
| Nombre y email leídos de la base | `src/middlewares/auth.middleware.js` | El menú de la cuenta muestra el nombre nuevo en todas las sesiones |
| Formularios del navegador | `public/js/profile.js` | Validación, requisitos de la contraseña en vivo y avisos sin recargar |
| Accesos | menú de la cuenta (`main.handlebars`) y la pregunta "¿Cómo cambio mi nombre o mi contraseña?" en `src/data/faq.js` | Encontrar la página |

### Cómo funciona

1. **Datos.**
   - `PUT /profile` toma solo `first_name` y `last_name`, recorta los espacios y junta los repetidos.
   - Exige los dos y como mucho 50 caracteres cada uno. Un valor que no es texto (un objeto con `$ne`, un array) queda vacío y se rechaza.
   - El email no se cambia: identifica la cuenta y sus compras.
   - Guarda con `runValidators`.
2. **Nombre al día en todas las sesiones.**
   - El token guarda el nombre que había al iniciar sesión.
   - `attachUser` ya leía de la base el rol y la versión de sesión; ahora también nombre, apellido y email, y con eso pisa los del token. Es la misma consulta, con dos campos más.
   - En el navegador, `profile.js` actualiza el nombre del menú y las iniciales sin recargar.
3. **Contraseña.**
   1. Cuenta el intento en `passwordChangeLimiter`: 5 por cuenta y conexión cada 15 minutos, como el login. Al llegar al límite, responde 429 aunque la contraseña sea la correcta.
   2. Compara la contraseña actual con bcrypt. Si falla, cuenta un intento.
   3. Aplica a la nueva la misma `passwordProblem` del registro, contra el nombre y el email de la cuenta. Rechaza que sea igual a la actual.
   4. Guarda el hash nuevo y sube `sessionVersion` en una sola operación, así todos los tokens anteriores dejan de valer.
   5. Borra cualquier link de "olvidé mi contraseña" pendiente y le entrega a esta sesión un token nuevo: quien cambió la contraseña sigue adentro y los demás dispositivos quedan afuera.
4. **El formulario.**
   - Lista de requisitos marcada mientras se escribe, la misma del registro.
   - Error junto al campo, con el foco ahí.
   - El botón queda deshabilitado mientras envía.
   - Tiene un campo `username` oculto con el email, para que el gestor de contraseñas guarde la nueva en la cuenta correcta.

### Por qué

- **Pedir la contraseña actual:** con una sesión abierta en una computadora ajena, cualquiera podría cambiarla y quedarse con la cuenta. Por la misma razón tiene su propio límite de intentos: sin él, esa sesión serviría para probar contraseñas sin el freno del login.
- **Cerrar las otras sesiones:** si alguien cambia la contraseña porque sospecha de un acceso, ese acceso tiene que terminar en ese momento y no cuando venza el token (24 horas).
- **Leer nombre y email de la base en lugar de firmar un token nuevo al cambiar el nombre:** un token nuevo solo actualizaría este dispositivo.
- **De paso:**
  - `npm run dev:memory` vacía `BREVO_API_KEY` antes de cargar la app: una prueba local muestra el email en la consola aunque el `.env` tenga la clave.
  - El cancelado de órdenes usaba la opción `new` de Mongoose, que la versión 9 marca como deprecada: ahora usa `returnDocument: "after"`.

### Tests

`test/profile.test.js` (14 tests):
- **Página:** login obligatorio con vuelta a `/perfil`; datos escapados; el enlace en el menú.
- **Datos:** el cambio se ve en otra sesión; vacíos, largos, operadores `$`, arrays y 10.000 caracteres se rechazan; email, rol, `sessionVersion` y carrito se ignoran; 401 sin sesión.
- **Contraseña:**
  - esta sesión sigue y la otra recibe 401;
  - la contraseña vieja deja de servir y la nueva entra;
  - el link de recuperación pendiente se borra;
  - una contraseña actual incorrecta se rechaza;
  - la nueva cumple la regla del registro, sin el nombre y distinta de la actual;
  - datos faltantes o que no son texto se rechazan;
  - el límite de 5 intentos frena aunque después llegue la contraseña correcta;
  - 401 sin sesión.

---

## Asistente de compra (30/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `GET /api/assistant/help` | `src/routes/assistant.route.js` | Las preguntas frecuentes en el formato del asistente: la misma fuente que `/ayuda` (`buildFaq`) |
| `GET /api/assistant/categories` | mismo archivo | Categorías con productos publicados y con stock |
| `GET /api/assistant/options?category=` | mismo archivo | Presupuestos y marcas de una categoría, armados con los productos reales |
| `GET /api/assistant/products?category=&maxPrice=&brand=` | mismo archivo | Hasta 3 productos (los más vistos) y el link al catálogo con los mismos filtros |
| Burbuja y panel | `src/views/layouts/main.handlebars`, `public/js/assistant.js`, `public/css/styles.css` | Conversación guiada en todas las páginas salvo el panel de administración |

### Cómo funciona

1. La burbuja empieza oculta y `assistant.js` la muestra: sin JavaScript no aparece, así nunca queda un botón que no hace nada.
2. Al abrir, el foco va al título del panel y aparecen las respuestas rápidas:
   - Ayudame a elegir un producto;
   - ¿Cómo pago?;
   - Envíos;
   - Garantía;
   - Mis compras (link a la página, o a ingresar si no hay sesión).
3. **"Ayudame a elegir"** tiene tres pasos:
   - **categoría:** solo las que tienen stock, con su cantidad;
   - **presupuesto:** con cortes en el tercio y los dos tercios de los precios reales, más "Sin límite";
   - **marca:** solo si hay más de una.
   El resultado son hasta 3 productos, primero los más vistos y a igualdad el más barato, con el link "Ver todos en el catálogo".
4. **Texto libre:** busca en las preguntas frecuentes por la raíz de cada palabra (las primeras 5 letras, sin tildes), así "rechazaron" encuentra "rechazado".
   - Descarta palabras vacías ("cuando", "puedo"…).
   - Coincidir con la pregunta vale el doble que con la respuesta.
   - Solo ofrece las que se acercan a la mejor coincidencia.
   - Si no hay ninguna, ofrece ver todas las preguntas.
5. Cada opción elegida se muestra como mensaje del usuario y el foco pasa a la primera opción nueva. La conversación es un `role="log"` con `aria-live`, para que el lector de pantalla anuncie lo nuevo. Escape cierra el panel y devuelve el foco a la burbuja.

### Por qué

- **Sin IA:** no cuesta, responde al instante, no puede inventar precios ni condiciones y no se lo puede manipular con instrucciones escritas en el chat. Las respuestas son las mismas de `/ayuda`, que salen de las reglas del sistema.
- **La API valida todo contra el catálogo:**
  - una categoría inventada (o un objeto como `{ "$ne": … }`) responde 400;
  - una marca de otra categoría o un presupuesto que no es un número se ignoran.
  Solo se devuelven los datos que se muestran: nada de vistas ni stock exacto, salvo "últimas unidades".
- **Presupuestos con los precios reales:** con montos fijos ("hasta $50.000"), una categoría barata tendría opciones vacías y una cara, una sola opción útil.
- **Panel no modal:** el comprador puede seguir mirando la página con el asistente abierto. Por eso no atrapa el foco. Escape y el botón ✕ lo cierran.
- **En celular:** la burbuja es solo el ícono (56 × 56 px) y conserva el nombre accesible. El panel ocupa el ancho de la pantalla, y los avisos (toasts) suben para no quedar debajo de la burbuja.

### Tests

En `test/assistant.test.js` (6 tests):
- la ayuda del asistente es la misma que la de `/ayuda`;
- solo categorías con productos a la venta;
- presupuestos y marcas reales (sin marcas que solo tienen productos agotados o pausados);
- hasta 3 productos, ordenados y con el link al catálogo;
- validación de la URL;
- la burbuja no aparece en el panel de administración.

---

## Preguntas frecuentes (30/11/2026)

### Qué se agregó

- Página **`/ayuda`** con las preguntas agrupadas por tema (comprar, pagos, envíos y garantía, cuenta y seguridad), un buscador y enlaces directos a cada pregunta (`/ayuda#id`). Se llega desde "Ayuda" en el menú y desde el pie de página.
- Archivos: `src/data/faq.js`, `src/views/help.handlebars`, `public/js/faq.js`, ruta `/ayuda` en `src/routes/views.route.js`, estilos en `public/css/styles.css`.

### Cómo funciona

1. `buildFaq()` devuelve los temas con sus preguntas. Cada pregunta tiene un `id` estable, la pregunta, la respuesta en párrafos y palabras clave para el buscador. **Las cifras de las respuestas salen de las constantes del sistema**: `ORDER_TTL_MINUTES` (reserva), `RESET_MINUTES` (link de recuperación), `LOGIN_MAX_ATTEMPTS` y `LOGIN_WINDOW_MINUTES` (bloqueo del login), `SESSION_HOURS` (sesión), `INTERESTS_DAYS` (cookie de recomendaciones) y las reglas de `passwordPolicy.js`.
2. La ruta arma, para cada pregunta, el texto que usa el buscador (tema, pregunta, respuesta y palabras clave), en minúsculas y sin tildes.
3. Cada pregunta es un `<details>`: se abre y se cierra con teclado y con el lector de pantalla, sin JavaScript. El resumen mide 48 px de alto.
4. `faq.js` filtra mientras se escribe:
   - normaliza tildes y mayúsculas, así "contrasena" encuentra "contraseña";
   - exige todas las palabras;
   - abre las coincidencias;
   - oculta los temas vacíos y anuncia la cantidad de resultados.
   Si la dirección trae `#id`, abre esa pregunta y le pasa el foco. Sin JavaScript se ven todas las preguntas.

### Por qué

- **Las respuestas no pueden contradecir al sistema:** si mañana el plazo cambia, una ayuda escrita a mano quedaría vieja sin que nadie lo note. Leyendo las constantes, la respuesta cambia con la regla. Hay un test que lo comprueba.
- Para leerlas desde la ayuda, `loginLimiter.js`, `auth.js` e `interests.js` ahora exportan esas cifras como constantes (antes estaban escritas dentro de cada función).
- **`<details>` y no un acordeón propio:** es nativo, accesible y funciona sin JavaScript.
- **Una sola fuente:** el mismo `buildFaq()` servirá para el asistente y para el contacto.

### Tests

`test/faq.test.js` (3 tests): ids únicos y respuestas completas; las cifras de las respuestas son las de las constantes; la página muestra todas las preguntas y está enlazada en el menú y en el pie.

---

## Pago con Mercado Pago, parte 2: avisos firmados y vencimiento de órdenes (30/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `POST /api/payments/webhook` | `src/routes/payments.route.js` | Recibe los avisos de Mercado Pago; sin firma válida responde 401 y no toca nada |
| `isValidSignature`, `manifestFor` | `src/utils/webhookSignature.js` | HMAC-SHA256 del manifiesto `id:…;request-id:…;ts:…;` con `MP_WEBHOOK_SECRET`, comparado en tiempo constante |
| `handleNotification` | `src/services/payments.service.js` | Consulta el pago real a la API y lo aplica a su orden |
| `applyPayment` | mismo archivo | La misma lógica para la vuelta del comprador y para el webhook |
| `cancelOrder` | mismo archivo | Cancela una orden y devuelve el stock, con una transición condicional |
| `expireStaleOrders`, `ORDER_TTL_MINUTES` | mismo archivo y `src/server.js` | Las órdenes sin pagar vencen a las 2 horas (las de pago en proceso, a los 3 días) y devuelven el stock |
| `cancelReason`, `cancelledAt` e índice `{ status, createdAt }` | `src/models/order.model.js` | Por qué se canceló una orden; búsqueda rápida de las vencidas |

### Cómo funciona

1. **La preferencia** ahora vence junto con la orden: `expires`, `expiration_date_from` y `expiration_date_to` (2 horas). Así Mercado Pago no acepta pagos de una orden ya cancelada. Con https, además lleva `notification_url = ${APP_URL}/api/payments/webhook`. Las direcciones salen de `APP_URL` y no del `Host` del pedido.
2. **El aviso.** Mercado Pago manda `?data.id=<pago>&type=payment` con los encabezados `x-signature` (`ts=…,v1=…`) y `x-request-id`. El servidor:
   - arma el manifiesto;
   - calcula el HMAC con la clave secreta del panel de Webhooks;
   - lo compara con `v1` usando `crypto.timingSafeEqual`.
   Si la firma no coincide, o no hay clave configurada, responde 401.
3. **Con firma válida**, `handleNotification` consulta `GET /v1/payments/:id`, busca la orden por `external_reference` y llama a `applyPayment`:
   - **`approved`**, por el total de la orden → "pagada", solo si estaba pendiente.
   - **`cancelled`, `refunded` o `charged_back`** → "cancelada", aunque estuviera pagada, y el stock vuelve.
   - **`rejected`** → sigue pendiente, para reintentar con otro medio.
   - **`pending` / `in_process`** → sigue pendiente, como "Pago en proceso".
4. **Si algo falla** (la API no responde, el monto no coincide), responde 500 para que Mercado Pago reintente. Los avisos de otros tipos o de pagos sin una orden de la tienda responden 200 y se ignoran.
5. **Vencimiento.** `expireStaleOrders` corre al iniciar el servidor y cada 10 minutos. Cancela las órdenes pendientes con más de 2 horas, o más de 3 días si el pago está en proceso, y devuelve su stock. Pagar una orden vencida responde 409 y la cancela en ese momento.

### Por qué

- **Webhook además de la vuelta:** si el comprador paga y cierra la pestaña, la orden quedaba pendiente para siempre. El aviso de Mercado Pago llega igual.
- **Firma y consulta a la API:** la firma prueba que el aviso viene de Mercado Pago. Además, el estado nunca se toma del cuerpo del aviso: se consulta a la API con el token de la tienda.
- **Transiciones condicionales:** `cancelOrder` usa `findOneAndUpdate({ _id, status: { $in: … } })`. De dos procesos que cancelan a la vez (un aviso repetido y el vencimiento), solo uno encuentra la orden y el stock vuelve una vez. Hay tests con avisos simultáneos.
- **Responder 500 cuando falla:** Mercado Pago reintenta los avisos que no recibieron 200. Como todo es condicional, reintentar no aplica nada dos veces.
- **Un pago aprobado para una orden ya cancelada no la revive:** el stock pudo venderse a otra persona. Queda para reintegrar en el panel de ventas (ver "Varios pagos para una misma compra"). Es un caso muy raro, porque la preferencia vence con la orden.
- **2 horas de reserva:** alcanza para pagar con tarjeta o con dinero en cuenta, sin dejar el stock trabado un día entero. Los pagos en efectivo, que quedan "en proceso", tienen 3 días.

### Límites conocidos

- El vencimiento corre mientras el servicio está despierto. En el plan gratuito de Render el servicio se duerme, y las órdenes vencidas se cancelan al despertar (al iniciar corre una vez).
- El webhook necesita https: en desarrollo los avisos no llegan a `localhost`.
- No hay reintegro automático de un pago aprobado sobre una orden cancelada.

### Tests

En `test/webhook.test.js` (14 tests):

- Firma:
  - sin firma, con otra clave, con la firma de otro pago o con un formato inválido → 401;
  - sin clave configurada se rechaza todo.
- Avisos:
  - un pago aprobado marca la orden como pagada sin que el comprador vuelva;
  - tres avisos iguales a la vez aplican el cambio una vez;
  - un reintegro cancela una orden pagada y devuelve el stock;
  - un rechazo deja la orden pendiente;
  - un aviso tardío no deshace un pago;
  - los avisos de otros tipos u otras tiendas se ignoran;
  - si la API falla o el monto no coincide → 500.
- Vencimiento:
  - dos procesos a la vez devuelven el stock una vez;
  - un pago en proceso espera más y una orden pagada no vence;
  - no se puede pagar una orden vencida;
  - la preferencia vence con la orden y lleva `notification_url` y `back_urls` de `APP_URL`;
  - el detalle explica la reserva y por qué se canceló la compra.

---

## Recuperar la contraseña por email y versión de sesión (25/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `sessionVersion` en el usuario y `sv` en el token | `src/models/user.model.js`, `src/utils/auth.js` | Poder cerrar todas las sesiones de una cuenta de una vez |
| `currentAccount` en `attachUser` | `src/middlewares/auth.middleware.js` | Además de la firma y la revocación, compara la versión de sesión; el rol sale de la base |
| Colección `passwordresets` | `src/models/passwordReset.model.js` | Pedidos pendientes: usuario, **hash** del token y vencimiento (índice TTL) |
| `sendResetEmail`, `findValidReset`, `consumeReset`, `clearResets` | `src/utils/passwordReset.js` | Token de un solo uso que vence a los 30 minutos y email con el link |
| `mailer.send`, `appUrl`, `escapeHtml` | `src/utils/mailer.js` | Envío con la API de Brevo (con `fetch`, sin SDK); el dominio del link sale de `APP_URL` |
| `POST /api/sessions/forgot` y `POST /api/sessions/reset` | `src/routes/sessions.route.js` | Pedir el link y crear la contraseña nueva; `forgotLimiter` (3 por email y 10 por conexión, cada hora) |
| Páginas `/recuperar` y `/restablecer` | `forgot.handlebars`, `reset.handlebars`, `public/js/recover.js`, `styles.css` | Formularios y el link "¿Olvidaste tu contraseña?" en el login |
| Variables nuevas | `.env.example` | `APP_URL`, `BREVO_API_KEY`, `MAIL_FROM`, `MAIL_FROM_NAME` |

### Cómo funciona

1. **El pedido.** `/recuperar` valida el email y lo cuenta en el límite.
   - **Responde siempre el mismo mensaje.**
   - Si la cuenta existe, envía el email **después de responder**, así ni el texto ni la demora revelan qué emails tienen cuenta.
2. **El token.** `sendResetEmail` borra los pedidos anteriores de la cuenta y genera 32 bytes aleatorios en `base64url`. En la base guarda solo su SHA-256, con vencimiento a los 30 minutos.
3. **El link.** Es `${APP_URL}/restablecer?token=…`. `/restablecer` responde con `Referrer-Policy: no-referrer` y muestra el formulario si el pedido sigue vigente; si no, ofrece pedir otro.
4. **La contraseña nueva.** `POST /api/sessions/reset`:
   - aplica la regla del registro;
   - recién entonces consume el token con `findOneAndDelete`;
   - guarda el hash nuevo y suma 1 a `sessionVersion` en el mismo `updateOne`;
   - borra los demás pedidos y limpia el bloqueo de login de esa cuenta.
5. **En cada pedido con sesión.** `attachUser`:
   - verifica la firma;
   - mira que el token no esté revocado (logout);
   - busca la cuenta (`role sessionVersion`) y compara la versión.
   Si la contraseña se recuperó después de firmar el token, o la cuenta ya no existe, la sesión se descarta. Los tokens sin `sv`, de antes de este cambio, cuentan como versión 0.

### Por qué

- **Recuperación sin el administrador:** quien olvida la contraseña prueba que es dueño del email y la cambia solo.
- **Dos mecanismos de sesión:**
  - la lista de tokens revocados sigue sirviendo para cerrar **una** sesión (logout);
  - la versión de sesión cierra **todas** de una vez, sin guardar cada token.
- **`APP_URL` y no el `Host` del pedido:** con el `Host`, alguien podría pedir el link de otra persona con `Host: sitio-falso.com` y robarle el token desde un email legítimo. Hay un test con `Host` y `X-Forwarded-Host` falsos.
- **Hash del token, misma respuesta y envío en segundo plano:** un backup de la base no sirve para usar links pendientes, y el formulario no sirve para averiguar qué emails tienen cuenta.
- **Validar antes de consumir:** una contraseña débil no gasta el link.
- **El rol se lee de la base:** como `attachUser` ya busca la cuenta, quitarle el rol de administrador a alguien corta su acceso en ese momento, no cuando vence su token de 24 horas.

### Límites conocidos

- Cada pedido con sesión hace una consulta más, por `_id`, que es el índice principal.
- El límite de pedidos vive en la memoria del proceso.
- Si Brevo falla, la persona ve el mismo mensaje y el error queda en el log.
- Sin dominio propio, los emails pueden llegar a spam.
- Todavía no hay "cambiar contraseña" desde un perfil en la tienda (la biblioteca sí lo tiene).

### Tests

En `test/passwordReset.test.js` (10 tests). Ninguno llama a Brevo.

- Pedido:
  - misma respuesta con y sin cuenta;
  - hash en la base;
  - `Host` falso.
- Validación del email y límite de pedidos.
- Restablecer:
  - cierra la sesión de los dos dispositivos;
  - la contraseña vieja deja de servir;
  - el link no sirve dos veces;
  - pedir otro link anula el anterior;
  - un link vencido no sirve;
  - una contraseña débil no gasta el link.
- Ataques: tokens inventados u operadores, y dos usos simultáneos (gana uno).
- El email escapa el nombre.
- Quitar el rol de administrador corta el acceso al panel.
- El login ofrece recuperar la contraseña.

---

## Pago con Mercado Pago, parte 1: Checkout Pro y vuelta verificada (25/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `status` y `payment` en la orden | `src/models/order.model.js` | La orden nace "pendiente" y guarda los datos del pago tal como los informa Mercado Pago |
| Cliente de la API | `src/services/mercadoPago.js` | `createPreference` y `getPayment` con el `fetch` de Node, sin SDK; `PaymentError`; `paymentsConfigured()` |
| `startPayment` | `src/services/payments.service.js` | Arma la preferencia con los productos y precios de la orden guardada |
| `confirmPayment` | mismo archivo | Consulta el pago real y actualiza la orden con una transición condicional |
| `POST /api/orders/:oid/pay` | `src/routes/orders.route.js` | Devuelve la dirección de Checkout Pro de una orden propia y pendiente |
| `GET /orders/:oid/pago` | `src/routes/views.route.js` | Vuelta desde Mercado Pago: confirma y redirige al detalle |
| `paymentState(order)` | mismo archivo | Etiqueta y mensaje de cada estado: pendiente, pago en proceso, rechazado, pagada, demostración |
| Pantallas | `checkout.handlebars`, `orderDetail.handlebars`, `orders.handlebars`, `public/js/checkout.js` | "Pagar con Mercado Pago", el estado en "Mis compras" y reintento desde el detalle |

### Cómo funciona

1. **"Pagar con Mercado Pago" en el checkout.**
   - `POST /api/orders` crea la orden como antes: reserva el stock y vacía el carrito, ahora con `status: "pendiente"`.
   - Después, `POST /api/orders/:oid/pay` crea la preferencia y el navegador va a `init_point`.
   - Si Mercado Pago no responde, la orden queda pendiente y el comprador va a su detalle, donde puede volver a intentarlo.
2. **La preferencia.**
   - Un ítem por línea de la orden, con `unit_price` y `quantity` de la orden guardada y `currency_id: "ARS"`.
   - `external_reference` es el id de la orden.
   - Las tres `back_urls` apuntan a `/orders/:oid/pago`.
   - `auto_return: "approved"` solo con https, porque Mercado Pago no vuelve solo a un sitio http y no acepta `localhost`.
   - El id de la preferencia queda en la orden.
3. **La vuelta.** De la URL solo se usa `payment_id`, y solo si son dígitos. `confirmPayment` consulta `GET /v1/payments/:id` y comprueba:
   - que `external_reference` sea esta orden;
   - que, si está aprobado, `transaction_amount` sea igual al total de la orden.
   Después guarda id, estado, detalle y medio de pago.
4. **Solo `approved` pasa la orden a "pagada".**
   - `rejected` la deja pendiente con el aviso "Pago rechazado" y el botón para reintentar.
   - `pending` e `in_process` la dejan como "Pago en proceso".
   - La actualización es `updateOne({ _id, status: "pendiente" }, …)`: si ya estaba pagada, no se toca.
5. **Redirección final.** La vuelta redirige con 303 a `/orders/:oid?pago=1`. Recargar el detalle no vuelve a consultar ni a escribir. El aviso sale del estado guardado, no de la URL.

### Por qué

- **Precios de la base:** el navegador no manda precios ni totales. Aunque el precio del producto cambie después de comprar, se cobra lo que quedó en la orden (hay un test que lo comprueba).
- **No confiar en la URL de vuelta:** cualquiera puede escribir `?status=approved`. Solo cuenta lo que responde la API con el token de la tienda, y además el pago tiene que ser de esta orden y por su total.
- **Transición condicional:** dos vueltas simultáneas, o un aviso viejo de "rechazado" que llega tarde, no deshacen una orden pagada. Es la misma idea que el descuento de stock atómico del checkout.
- **Sin SDK:** son dos llamadas HTTP. El `fetch` de Node 24 alcanza, con tiempo límite de 10 s y `X-Idempotency-Key` en los POST. Una dependencia menos para auditar.
- **Token solo en el servidor:** sale de `MP_ACCESS_TOKEN`, nunca llega al navegador ni a los logs. Los errores de la API se registran sin el token y al comprador le llega un mensaje genérico.
- **Sin token, la tienda sigue funcionando:** no muestra el botón de pago y la API responde 503 "Los pagos no están configurados".
- **Compras anteriores:** no tienen `status`. Se muestran como "Demostración" y no se pueden pagar.

### Límites conocidos (parte 2)

- No hay webhook todavía. Si el comprador cierra la pestaña después de pagar y no vuelve, la orden queda pendiente hasta que entre a su detalle por la vuelta. La parte 2 suma la notificación con firma verificada.
- El stock reservado de una orden que nunca se paga no vuelve solo. La parte 2 lo devuelve cuando el pago se rechaza en forma definitiva o la orden vence.
- La vuelta automática (`auto_return`) solo funciona en el sitio publicado con https. En desarrollo se usa el botón "Volver al sitio" o se arma la URL de vuelta a mano.

### Tests

En `test/payments.test.js` (11 tests). Ninguno llama a Mercado Pago: se reemplazan `createPreference` y `getPayment` del cliente.

- La orden nace pendiente.
- La preferencia usa los precios guardados aunque el producto cambie de precio.
- Pagar: solo el dueño y solo una orden pendiente; sin token, 503.
- Vuelta aprobada → pagada, ignorando lo que dice la URL.
- Una URL sin `payment_id` válido no cambia nada.
- Se rechaza un pago de otra orden o por otro monto.
- Pago rechazado y en proceso → la orden sigue pendiente, con su aviso.
- Doble vuelta y aviso tardío no deshacen el pago.
- Nadie confirma una orden ajena.
- Las compras viejas se ven como demostración.

En el navegador, con la cuenta vendedora de prueba: el checkout de Mercado Pago abrió con el total de la orden ($400). Para completar el pago, Mercado Pago exige una cuenta compradora de prueba ("Una de las partes con la que intentás hacer el pago es de prueba").

---

## Recomendaciones por intereses (25/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Cookie `tg_intereses` | `src/utils/interests.js` | Guarda en el navegador qué categorías y marcas mira cada visitante, sin datos personales |
| `readInterests(req)` | mismo archivo | Lee la cookie y descarta todo lo que no sea una categoría o marca del catálogo |
| `recordInterest(req, res, { category, brand })` | mismo archivo | Suma una visita y reescribe la cookie (30 días) |
| `clearInterests(res)` y `topInterest(interests)` | mismo archivo | Borrar la cookie; elegir la categoría más vista |
| `isVisitor(req)` | `src/routes/views.route.js` | Ni el administrador ni los bots cuentan como visitantes (lo comparte con el contador de vistas) |
| `pickRecommended(interest, excludeId)` | mismo archivo | Hasta 4 productos de la categoría más vista, primero los de las marcas más vistas |
| `POST /intereses/olvidar` | mismo archivo | Borra la cookie y vuelve al inicio con una confirmación |
| Sección "Porque viste …" | `src/views/index.handlebars`, `public/css/styles.css` | Productos recomendados, aviso de qué se guarda y botón "Olvidar lo que miré" |
| "Lo más visto" en el panel | `src/views/admin.handlebars` y ruta `/admin` | Top 5 de productos, categorías y marcas por vistas |

### Cómo funciona

1. **Qué cuenta como interés.** Ver la página de un producto suma su categoría y su marca. Entrar a la primera página de una categoría suma la categoría. En los dos casos, solo si es un visitante real.
2. **La cookie.**
   - Formato: `teclados~3|mouse~1/Razer~2|Cooler Master~1`. A la izquierda de `/` van las categorías y a la derecha las marcas, cada una con su cantidad.
   - Ningún nombre del catálogo usa `|`, `~` ni `/`, así que no hace falta escapar nada.
   - Guarda hasta 5 categorías y 10 marcas, las más vistas. Cada cantidad tiene un tope de 99.
   - Opciones: `HttpOnly`, `SameSite=Lax`, `Secure` en producción y 30 días de duración.
3. **Al leerla, `readInterests` la valida entera.**
   - Si es más larga que 600 caracteres o no es texto, se descarta.
   - Cada nombre tiene que existir en `CATEGORIES` (categorías) o en la lista de marcas, y cada cantidad tiene que ser un entero positivo.
   - Lo demás se ignora: `__proto__`, `<script>`, categorías inventadas y nombres repetidos.
4. **En el inicio**, `topInterest` elige la categoría más vista y `pickRecommended` trae hasta 24 productos a la venta de esa categoría, ordenados por vistas.
   - Los reordena poniendo primero los de las marcas que más mira el visitante, y se queda con 4.
   - No repite el producto de la imagen grande.
   - Si no hay ninguno, la sección no aparece.
5. **"Olvidar lo que miré"** es un formulario POST. El servidor borra la cookie (`clearCookie` con las mismas opciones) y redirige a `/?olvidado=1`, que muestra la confirmación sin recomendaciones.
   - En esa redirección la cookie vieja todavía viaja: por eso la página ignora las recomendaciones cuando trae `olvidado=1`.
6. **En el panel**, tres agregaciones suman las vistas por categoría y por marca, y una consulta trae los productos más vistos. Son totales de la tienda, armados con el contador de vistas que ya existía.

### Por qué

- **Una cookie en lugar de guardar en la base:** no hay que identificar al visitante ni tener cuentas para recomendar. Lo que se sabe de él vive solo en su navegador, vence sola a los 30 días y se borra con un botón.
- **Sin datos personales:** solo nombres de categorías y marcas del catálogo, que son públicos. Ni ids de producto, ni email, ni IP.
- **Validar todo al leer:** la cookie la escribe el servidor, pero cualquiera puede editarla. Como solo se aceptan nombres de una lista conocida, nada de la cookie llega a una consulta ni a la página sin pasar por esa lista.
- **`HttpOnly`:** el navegador no necesita leerla. Así un script inyectado tampoco puede leerla.
- **Olvidar con POST:** con un GET, cualquier imagen o link de otro sitio podría borrar los intereses. `SameSite=Lax` y el POST lo evitan.
- **No cuentan el administrador ni los bots:** si no, el administrador revisando la tienda y los buscadores llenarían las recomendaciones y las estadísticas.
- **Las estadísticas del panel son agregadas:** muestran qué interesa en la tienda, no qué miró cada persona. La API pública no expone nada de esto.

### Límites conocidos

- La recomendación usa la categoría más vista y no mezcla categorías.
- Si el visitante borra las cookies o cambia de navegador, empieza de cero.
- Las vistas por categoría y marca del panel suman las vistas de los productos actuales: si un producto cambia de categoría, sus vistas pasan con él.

### Tests

En `test/interests.test.js` (12 tests):

- Cookie:
  - solo acepta nombres del catálogo, con cantidades enteras y tope;
  - descarta `__proto__`, `<script>`, cantidades negativas o no numéricas y cookies largas o que no son texto;
  - se guarda con `HttpOnly`, `SameSite=Lax` y 30 días, sin el id del producto.
- Qué cuenta:
  - entrar a una categoría cuenta, pero no a una inventada;
  - el administrador y los bots no guardan nada.
- Inicio:
  - sin intereses no hay sección;
  - con intereses, la categoría más vista y primero las marcas más vistas;
  - no se repite el producto de la imagen grande;
  - "Olvidar" borra la cookie, confirma y deja de recomendar;
  - olvidar no responde a GET.
- Panel: lo más visto solo para el administrador.

---

## Importar productos desde JSON (25/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `planImport(rows)` | `src/services/catalogImport.js` | Revisa cada fila y dice si se crea, se actualiza, no cambia o tiene un error, sin guardar nada |
| `applyImport(rows)` | mismo archivo | Vuelve a revisar todo y guarda con un solo `bulkWrite`, solo si no hay errores |
| `previewOf(plan)` | mismo archivo | Lo que ve el navegador: resumen y filas, sin los datos completos |
| `POST /api/products/import/preview` y `POST /api/products/import` | `src/routes/products.route.js` | Vista previa y confirmación, solo para administradores. Cuerpo `{ products: [...] }` |
| Límite propio de 1 MB | `src/app.js` | La importación recibe hasta 200 productos; el resto de la API sigue en 100 KB |
| Diálogo "Importar JSON" | `src/views/admin.handlebars`, `public/js/catalogImport.js`, `public/css/styles.css` | Plantilla por categoría, elegir archivo, vista previa y confirmar |
| Catálogo de ejemplo | `docs/catalogo-ejemplo.json` | 15 componentes y monitores con modelos reales, pausados y sin stock |

### Cómo funciona

1. **Leer cada fila.**
   - Cada fila tiene que ser un objeto.
   - Pasa por `pickProductFields`, la misma lista de campos permitidos que un alta, así que `_id`, `views`, `$set` y cualquier clave desconocida se ignoran. `featured` se descarta, porque el destacado se elige en el panel.
   - El código (`code`) es obligatorio y se pasa a mayúsculas, como lo guarda el modelo.
2. **Buscar lo que ya existe.** Dos consultas: los productos con esos códigos y los que ya usan esos nombres. Los dos campos tienen índice único.
   - Los `$in` se marcan con `mongoose.trusted`: son nuestros, con valores ya validados, y sin eso `sanitizeFilter` los trataría como texto literal.
3. **Revisar fila por fila, en orden:**
   - Código o nombre repetido dentro del archivo: "El código se repite en la fila 1".
   - Nombre que ya usa otro producto de la base.
   - En un producto nuevo, los campos obligatorios (`title`, `description`, `price`, `stock`, `category`).
   - Las reglas del catálogo (`applyCatalogRules`): tipo, marca y ficha de la categoría, combinando con lo guardado si el producto ya existe.
   - La validación del modelo (`validate()`), con los mensajes de Mongoose traducidos ("price: no puede ser menor que 0").
4. **Clasificar.** Si el código no existe, la fila se crea. Si existe, se comparan solo los campos que trae el archivo: si alguno cambia, se actualiza (y se listan los cambios); si no, queda "Sin cambios".
5. **Confirmar.** El servidor recalcula el plan. No usa el de la vista previa, porque la base pudo cambiar en el medio. Si hay alguna fila con error, responde 400 y no guarda nada. Si no, hace un solo `bulkWrite`:
   - `insertOne` para las altas, con los valores por defecto del modelo;
   - `updateOne` con `$set` de los campos del archivo para las actualizaciones.
6. **En el navegador.**
   - Lee el archivo, que puede pesar hasta 1 MB, y lo parsea. Si no es JSON muestra el error del parser.
   - Pide la vista previa y muestra el resumen y una fila por producto.
   - "Confirmar importación" queda desactivado si hay errores o si no hay nada para guardar.
7. **Plantilla.** Se arma en el navegador con `CATEGORIES`: un producto de ejemplo con todos los campos de la ficha y una clave `_ayuda` con las opciones de cada uno. La importación ignora esa clave.

### Por qué

- **Todo o nada:** con 50 filas y 3 errores, guardar 47 deja el catálogo a medias y obliga a buscar cuáles faltan. Es más simple corregir el archivo y volver a cargarlo, y la vista previa dice exactamente qué corregir.
- **Actualizar por código y solo lo que trae el archivo:** un archivo con `{ "code": "X", "price": 120 }` cambia el precio y nada más. Sirve para actualizar precios o stock en lote sin reescribir fichas.
- **Recalcular al confirmar:** la vista previa es informativa. Si el navegador enviara "lo que hay que hacer", alguien podría mandar un plan armado a mano.
- **Sin token de API:** la importación usa la sesión del administrador, que ya tiene cookie `HttpOnly`, límite de intentos y revocación. Un token aparte sería otro secreto para guardar y rotar.
- **Límite de 1 MB solo en esta ruta:** el parser general de 100 KB protege al resto de la API. El de importación va antes y el general no vuelve a leer un cuerpo ya leído.
- **El catálogo de ejemplo llega pausado y sin stock:** los precios son de referencia. Importarlo no publica nada hasta que alguien los revise y active cada producto en el panel. Solo trae los datos de ficha confirmados de cada modelo; lo dudoso queda vacío.

### Límites conocidos

- La importación no sube imágenes. `thumbnail` acepta una ruta `/image/...` ya subida o una dirección `https`; sin eso queda la imagen por defecto.
- Si dos administradores importan a la vez, el segundo puede chocar con un nombre que el primero acaba de crear. El índice único lo frena y responde 409, sin guardar duplicados.
- No se pueden borrar productos desde un archivo.

### Tests

En `test/import.test.js` (8 tests):

- Permisos: sin sesión 401 y cliente 403, y nada se guarda.
- La vista previa clasifica en crear, actualizar (con la lista de cambios) y sin cambios, sin guardar nada.
- Diez errores distintos, cada uno con su mensaje:
  - código repetido (sin distinguir mayúsculas);
  - marca de otra categoría;
  - ficha inválida;
  - nombre de otro producto;
  - precio negativo;
  - sin código, sin título y sin categoría;
  - fila que no es objeto.
- Rechazo de archivos que no son una lista, vacíos o de más de 200 productos.
- Operadores y campos no permitidos (`views`, `featured`, `_id`, `$set`) no llegan a la base.
- La confirmación crea y actualiza.
- Con una sola fila con error no se guarda nada.
- `docs/catalogo-ejemplo.json` se importa sin errores y queda pausado.

---

## Ficha técnica en el formulario del panel (25/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Campos Tipo, Marca, Modelo y Garantía | `src/views/admin.handlebars` | Los datos del catálogo que antes solo se podían cargar por la API |
| Sección "Ficha técnica" | mismo archivo | Contenedor que el navegador llena según la categoría |
| `productCatalogFields(form)` | `public/js/productForm.js` | Arma tipo, marca y ficha desde `CATEGORIES`, los llena al editar y los lee al guardar |
| Validación antes de enviar | `public/js/admin.js` | Corre `checkCategoryFields` y `cleanSpecs`, las mismas funciones que el servidor |
| Estilos de la ficha | `public/css/styles.css` | Una sección (`<fieldset>`) por grupo de la ficha, en grilla que se adapta al ancho |

### Cómo funciona

1. Al abrir el formulario, `load(product)`:
   - llena los menús de Tipo y Marca con los de la categoría;
   - crea un control por campo de la ficha, agrupados en `<fieldset>` con su `<legend>`.
   Según el tipo del campo, el control es:
   - **`select`:** un menú con sus opciones y "—" para "sin dato".
   - **`boolean`:** un menú Sí / No / —, porque "no sé" no es lo mismo que "No".
   - **`number`:** texto con teclado decimal (`inputmode="decimal"`) que acepta coma, igual que el servidor. La unidad va en la etiqueta: "Peso (g)".
   - **`text`:** texto de hasta 80 caracteres.
2. Al cambiar la categoría, todo se rearma y se conservan los valores que existen en la nueva y siguen siendo válidos. Por ejemplo, "RGB" o "Conexión" al pasar de mouse a auriculares.
3. Al guardar, `read()` junta los valores no vacíos, convierte Sí/No en `true`/`false` y corre `checkCategoryFields` y `cleanSpecs`.
   - Si algo falla, el mensaje es el mismo que daría el servidor ("Peso: debe ser un número").
   - `markInvalid` marca ese campo con `aria-invalid="true"` y le pasa el foco.
4. Se envía la ficha completa. En una edición reemplaza a la anterior, así que un campo que se vacía se borra.

### Por qué

- **La definición del catálogo arma el formulario:** sumar un campo o una marca en `catalogSchema.js` lo agrega a la validación, a la página del producto, a los filtros y ahora también al panel, sin tocar HTML.
- **Validar en el navegador con el mismo código:** el error aparece al instante junto al campo y no puede ser distinto del que da la API. La API igual valida todo, porque el navegador se puede saltear.
- **Sí/No como menú y no como casilla:** una casilla sin marcar se lee como "No". Con el menú, "—" deja el dato vacío y no aparece en la tienda.
- **Números como texto con teclado decimal:** `type="number"` rechaza la coma en algunos navegadores con idioma inglés y muestra flechas que no sirven para un peso o una frecuencia.

### Límites conocidos

- Los campos de la ficha no se marcan como obligatorios: todo es opcional, como en el servidor.
- El error del servidor se muestra arriba del botón Guardar y no se ubica en un campo; solo los errores que se detectan en el navegador marcan el campo.

### Tests

- `test/views.test.js`: el panel tiene Tipo, Marca, Modelo, Garantía y el contenedor de la ficha.
- `test/catalog.test.js`: la API acepta lo que envía el formulario: números como texto con coma, Sí/No, tipo vacío (`null`) y garantía vacía.
- En el navegador:
  - alta de un monitor con marca, tipo, modelo, garantía y 7 campos;
  - error "Peso: debe ser un número" con el foco en el campo;
  - edición que carga todos los valores;
  - sin desbordes a 375 px;
  - contraste de los títulos de sección de 6,18:1.

---

## Filtros del catálogo (20/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| `filter: true` en 27 campos de la ficha | `public/js/catalogSchema.js` | Marca qué campos ofrece filtrar cada categoría (conexión, socket, panel, resolución, RGB…) |
| `filterFields(category)` | mismo archivo | Lista los campos filtrables de una categoría |
| `readCatalogFilters(query, category)` | `src/utils/catalogFilters.js` | Lee los filtros de la URL y descarta los que no son válidos |
| `filtersToMatch(filters, category, except)` | mismo archivo | Convierte los filtros elegidos en condiciones de Mongo |
| `catalogFacets(Product, base, filters, category)` | mismo archivo | Opciones de cada filtro con la cantidad de productos, en una sola consulta |
| `RESERVED_PARAMS` | mismo archivo | Parámetros que ya usa `/products`; un test impide que un campo filtrable se llame igual |
| Bloque "Filtros" y filtros aplicados | `src/views/home.handlebars`, `public/css/styles.css` | Un menú por filtro y un chip "Marca: Razer ✕" para quitar cada uno |
| Envío automático y URL limpia | `public/js/filters.js` | Aplica el filtro al elegirlo, saca los campos vacíos de la URL y pliega los filtros en celular |

### Cómo funciona

1. La URL lleva un parámetro por filtro, con nombre legible: `/products?category=mouse&brand=Razer&sub=inalambricos&connection=Bluetooth&rgb=si`.
   - `brand` es la marca y `sub` la subcategoría.
   - Los campos de la ficha usan su propia clave.
   - Los sí/no se escriben `si` y `no`.
2. `readCatalogFilters` arma, para la categoría elegida, la lista de filtros posibles con sus opciones, en el orden de la definición del catálogo. Se queda solo con los parámetros que son texto y coinciden exactamente con una opción.
   - Sin categoría, el único filtro es la marca, con la lista de todas las marcas.
3. La consulta se arma en dos partes:
   - **Base:** publicado, categoría, búsqueda y stock.
   - **Filtros:** `filtersToMatch` traduce cada uno al campo de Mongo que le corresponde (`brand`, `subcategory` o `specs.<clave>`) y al valor guardado (`true`/`false` para los sí/no).
   El listado paginado usa la base más los filtros.
4. `catalogFacets` corre una sola agregación: `$match` con la base y un `$facet` con una rama por filtro. Cada rama aplica **todos los filtros menos el suyo** y agrupa por su campo.
   - Así, con Razer elegida, el menú de marca sigue mostrando "Logitech (1)" para cambiar de una a otra.
   - Los demás menús cuentan solo dentro de Razer.
5. Al armar las opciones se descartan las que tienen 0 productos, salvo la elegida. También se oculta todo filtro con una sola opción, porque no ayuda a elegir, salvo que ya esté aplicado.
6. Los links mantienen los filtros: paginación, orden y quitar un filtro (que conserva los demás). Los chips de categoría los quitan, porque la marca o el socket de una categoría no tienen sentido en otra.
7. En el navegador, `filters.js` hace tres cosas:
   - Envía el formulario al cambiar un menú.
   - En el evento `formdata`, saca los campos vacíos para que la URL no quede llena de parámetros vacíos.
   - En pantallas de 640 px o menos, pliega el bloque `<details>` si no hay filtros aplicados.
   Sin JavaScript, los filtros quedan abiertos y se aplican con el botón "Buscar".

### Por qué

- **Formulario GET y no una API con JavaScript:** el resultado es una URL que se puede compartir, guardar o abrir en otra pestaña, y que el botón "atrás" respeta. Funciona sin JavaScript y lo indexan los buscadores.
- **Las claves de Mongo nunca vienen de la URL:** el nombre del campo consultado (`specs.connection`) sale de la definición del catálogo, y el valor tiene que coincidir con una opción conocida.
  - Un parámetro como `specs.dpi=1` o `brand[$ne]=x` se ignora, y además `sanitizeFilter` sigue activo.
  - Por eso no hace falta ningún operador de Mongo armado con datos del usuario.
- **Valores inválidos se ignoran, no dan error:** un link viejo o mal escrito muestra el catálogo sin ese filtro en lugar de una página de error.
- **Conteos sin el filtro propio:** es lo que hacen las tiendas de referencia. Si cada menú contara con su propio filtro aplicado, elegir Razer dejaría el menú de marca con una sola opción y habría que limpiar para cambiar.
- **Una sola agregación con `$facet`:** con 6 filtros serían 6 consultas; así es una, y la base (`status`, `category`) usa los índices `{ category, brand }` y `{ category, subcategory }`.
- **Solo listas cerradas y sí/no:** un filtro de texto libre mostraría variantes del mismo valor escritas distinto. Los números (memoria, Hz, DPI) necesitan rangos, que quedan para más adelante.
- **`<details>` para plegar:** es nativo, se maneja con teclado y anuncia su estado a los lectores de pantalla sin ARIA extra. El resumen mide 44 px de alto para tocarlo cómodo.

### Límites conocidos

- No hay filtros por rango (precio, memoria, frecuencia) ni de selección múltiple (dos marcas a la vez).
- Los filtros de la ficha consultan `specs.<clave>` sin índice propio: se apoyan en el índice por categoría. Alcanza para un catálogo de cientos de productos; con miles habría que indexar los campos más usados.
- El conteo de los chips de categoría no tiene en cuenta la búsqueda ni los filtros.

### Tests

En `test/filters.test.js` (11 tests):

- Lectura de la URL:
  - acepta valores de la lista;
  - ignora la marca de otra categoría, los parámetros repetidos, los operadores, los nombres heredados (`constructor`), los campos que no son filtro, `rgb=true` y los textos de 10.000 caracteres.
- Ningún campo filtrable choca con `RESERVED_PARAMS`.
- Filtrado por marca, tipo, ficha y sí/no.
- Conteos sin el filtro propio y sin opciones vacías.
- Filtros aplicados con link para quitar cada uno.
- Los chips de categoría quitan los filtros y la paginación los conserva.
- Las URL maliciosas no rompen la página ni muestran HTML sin escapar.
- Los productos sin marca se siguen listando.
- Sin categoría, solo aparece el filtro de marca.

---

## Tests automáticos en GitHub y pull requests (18/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Workflow "Tests" | `.github/workflows/tests.yml` | Corre `npm ci`, `npm test` y `npm audit --omit=dev --audit-level=high` en cada pull request y en cada push a `main` |
| Plantilla de pull request | `.github/pull_request_template.md` | Cada PR cuenta qué cambia, cómo se probó, qué no se verificó y qué hacer después de unirlo |
| Insignia de estado | `readme.md` | Muestra si los tests de `main` pasan |

### Cómo funciona

1. Cada mejora se hace en su propia rama y se sube a GitHub como pull request contra `main`.
2. GitHub Actions corre el workflow en una máquina Ubuntu con Node 24, la misma versión mayor que usa Render. Los tests levantan su propia MongoDB en memoria y generan su `JWT_SECRET`, así que no necesitan secretos del repositorio.
3. El PR muestra el resultado del chequeo. Se une a `main` solo con el chequeo en verde, y recién ahí Render publica.

### Por qué

- **Antes no había un segundo control:** los tests corrían solo en la computadora de desarrollo. Ahora corren en una máquina limpia, instalando exactamente lo que dice `package-lock.json` (`npm ci`). Eso detecta los "en mi máquina anda" que vienen de archivos sin commitear o de dependencias instaladas a mano.
- **`permissions: contents: read` y `persist-credentials: false`:** el workflow solo lee el código. Si alguna acción o dependencia estuviera comprometida, no tendría un token con permiso de escritura en el repo.
- **`concurrency`:** un push nuevo a la misma rama cancela la corrida vieja, que ya no sirve.
- **Caché del binario de MongoDB:** `mongodb-memory-server` descarga unos 100 MB la primera vez. Con caché, las corridas siguientes tardan menos.
- **`npm audit` también en CI:** la misma regla que la compuerta local. Las vulnerabilidades altas o críticas en dependencias de producción frenan el PR.

### Límites conocidos

- Las acciones están fijadas por versión mayor (`@v4`), no por hash del commit. Fijarlas por hash es más seguro pero obliga a actualizarlas a mano. Dependabot podría hacerlo.
- El escaneo de secretos (ggshield) sigue corriendo solo localmente, en el hook de pre-commit. En CI necesitaría una clave de API guardada como secreto del repo.
- Que un PR con tests fallando no se pueda unir depende de activar la protección de la rama `main` en la configuración del repo.

---

## Componentes, monitores y categorías vacías (18/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Fichas de `procesadores`, `placas-de-video`, `memorias-ram`, `motherboards`, `gabinetes` y `monitores` | `public/js/catalogSchema.js` | Subcategorías, marcas cerradas y campos agrupados en secciones, como en las tiendas de referencia |
| Listas compartidas `SOCKETS` y `MEMORY_TYPES` | mismo archivo | El mismo socket o tipo de memoria se escribe igual en procesadores y motherboards |
| `GROUPS` | mismo archivo | Nombres de los tres grupos (Periféricos, Componentes, Monitores) para menús y filtros |
| Íconos de las categorías nuevas | `src/routes/views.route.js` (`CATEGORY_ICONS`) | Tarjetas del inicio y chips del catálogo; van con `aria-hidden` porque el nombre ya está escrito al lado |
| Ocultar categorías vacías | `src/routes/views.route.js` y `src/views/index.handlebars` | El inicio y los chips solo muestran categorías con productos publicados |

### Cómo funciona

1. Sumar una categoría es solo declararla en `CATEGORIES`. El enum del modelo (`CATEGORY_KEYS`), las etiquetas de Handlebars, la validación de la API y la ficha de la página del producto salen de ahí, así que no hubo que tocar el modelo ni las rutas.
2. Las claves con guion (`placas-de-video`, `memorias-ram`) se usan tal cual en la URL (`/products?category=placas-de-video`). Son legibles y no necesitan codificarse.
3. `getCategoriesWithCount()` sigue devolviendo todas las categorías con su cantidad, incluso las que tienen 0. Cada vista decide qué hacer con eso:
   - **Inicio:** solo las tarjetas con `count > 0`. Si no hay ninguna, no se muestra la sección "Categorías".
   - **Chips de `/products`:** las que tienen productos y además la elegida, aunque esté vacía. Quien llega por un link a `?category=gabinetes` ve el chip marcado y el mensaje "No encontramos productos", en lugar de un filtro invisible.

### Por qué

- **Ocultar las vacías:** con 11 categorías y productos solo en algunas, el inicio iba a mostrar seis tarjetas "0 productos" que llevan a páginas vacías. Una tienda que todavía no vende monitores no debería ofrecerlos. Cuando se cargue el primero, la tarjeta aparece sola.
- **Ocultarlas en la vista y no en la consulta:** el conteo es uno solo para el inicio y para el catálogo. Así la regla del chip elegido se resuelve sin una segunda consulta.
- **Listas compartidas:** si "LGA1700" estuviera escrito dos veces, un error de tipeo en una de las dos haría que un procesador y su motherboard dejaran de coincidir en el filtro por socket.
- **Campos elegidos:** son los que muestran HardGamers, Compra Gamer y Mexx en sus fichas, limitados a lo que sirve para comparar o filtrar. Lo que cambia mucho entre modelos y no se filtra (conectores de energía, puertos frontales, radiadores soportados, contenido de la caja) va como texto libre de hasta 80 caracteres. Lo que sí se va a filtrar (socket, tipo de memoria, panel, resolución, formato) va como lista cerrada.
- **Las placas de video tienen dos tipos de marca:** la subcategoría es el fabricante del chip (NVIDIA, AMD, Intel) y la marca es quien arma la placa (Asus, MSI, Gigabyte Aorus…). Así se puede buscar "RTX de MSI".

### Límites conocidos

- Todavía no hay filtros por marca, subcategoría ni campos de la ficha en `/products`.
- El formulario del panel todavía no muestra los campos de la ficha. Por ahora los componentes se cargan por la API.

### Tests

En `test/catalog.test.js`:

- Fichas de placa de video y procesador: números escritos como texto y socket inexistente.
- Campos de otra categoría y marcas que no corresponden.
- Todas las categorías pertenecen a un grupo de `GROUPS`.
- La ficha de un monitor sale con sus unidades ("27 pulgadas", "350 cd/m²").
- El inicio y los chips ocultan las categorías vacías, salvo la elegida.

---

## Catálogo técnico (18/11/2026)

### Qué se agregó

| Pieza | Archivo | Para qué |
|---|---|---|
| Definición del catálogo | `public/js/catalogSchema.js` | Categorías, subcategorías, marcas y ficha técnica de cada una |
| `cleanSpecs(category, specs)` | mismo archivo | Valida y limpia la ficha técnica de un producto |
| `checkCategoryFields({ category, subcategory, brand })` | mismo archivo | Comprueba que la subcategoría y la marca existan en la categoría |
| `specSheet(category, specs)` | mismo archivo | Arma la ficha para mostrar: secciones con filas "etiqueta: valor" |
| `CatalogError` | mismo archivo | Error de catálogo que la API convierte en una respuesta 400 con el motivo |
| Campos nuevos del producto | `src/models/product.model.js` | `subcategory`, `brand`, `model`, `warrantyMonths`, `specs` |
| `applyCatalogRules(data, current)` | `src/utils/productInput.js` | Aplica las reglas del catálogo en altas y ediciones |
| Ficha en la página del producto | `src/views/productDetail.handlebars` | Sección "Especificaciones" agrupada como en las tiendas de referencia |
| Seed que completa el catálogo | `src/data/seeders.js` | Agrega marca y ficha a los productos existentes sin pisar precio ni stock |

### Cómo está definida una categoría

```js
mouse: {
  label: "Mouse",
  group: "perifericos",
  subcategories: { "con-cable": "Con cable", inalambricos: "Inalámbricos" },
  brands: ["Logitech", "Razer", "Redragon", ...],
  sections: [
    { title: "Sensor", fields: [
      { key: "dpi", label: "DPI máximo", type: "number" },
      { key: "pollingHz", label: "Tasa de sondeo", type: "number", unit: "Hz" },
    ] },
    ...
  ],
}
```

Cada campo declara `key` (cómo se guarda), `label` (cómo se ve), `type` (`text`, `number`, `boolean` o `select`), `unit` en los números y `options` en las listas.

**Por qué una definición en datos y no un esquema de Mongoose por categoría:**
- Las fichas cambian seguido (una marca nueva, un campo más). Con la definición en un objeto, el cambio es una línea y no toca la base ni las rutas.
- De la misma definición salen la validación y la ficha que se muestra, y está pensada para generar también el formulario del panel, los filtros del catálogo y la plantilla de importación. Un solo lugar para cada regla.
- Mongoose guarda `specs` como `Mixed` (un objeto libre). La forma la garantiza `cleanSpecs` antes de guardar, no la base. Es el equilibrio habitual en catálogos con atributos distintos por categoría: un esquema rígido por categoría obligaría a una colección o a un discriminador por cada una.

### Cómo valida `cleanSpecs`

1. Si la categoría no existe, error.
2. Si la ficha no es un objeto (por ejemplo, un array), error.
3. **Lista de campos permitidos:** cualquier clave que no esté en la ficha de la categoría es un error que nombra las claves ("La ficha de Mouse no tiene estos campos: hotSwap"). Así no entran datos de otra categoría ni basura.
4. Por tipo:
   - **número:** acepta `26000` o `"26000"` y también la coma decimal (`"60,5"`), porque así se escribe en Argentina. Rechaza negativos, infinitos y texto.
   - **sí/no:** solo `true` o `false`; `"si"` es un error, para no adivinar.
   - **opción:** tiene que ser exactamente una de `options`.
   - **texto:** se recorta y tiene un máximo de 80 caracteres.
5. Los campos vacíos se omiten: una ficha a medio completar es válida y solo muestra lo cargado.

Devuelve una ficha **nueva y limpia**, no la que llegó. Así lo que se guarda siempre tiene el tipo correcto, aunque la entrada venga de un formulario (todo texto) o de un JSON.

### Cómo se aplican las reglas al crear y editar

`applyCatalogRules(data, current)` corre después de `pickProductFields` (que ya filtró campos y tipos básicos):

- **Alta:** valida subcategoría, marca y ficha contra la categoría enviada.
- **Edición:** combina lo enviado con lo que el producto ya tenía. Si solo cambia la ficha, se valida contra la categoría guardada. **Si cambia la categoría**, la subcategoría, la marca y la ficha que quedaron de la anterior también tienen que valer en la nueva; si no, la edición se rechaza diciendo qué falta. Es preferible a borrar datos sin avisar.
- Los errores de catálogo se traducen a `ProductInputError`, y la ruta los responde como 400 con el mensaje. Nunca llegan a un 500.

### Detalles de seguridad

- **`Object.hasOwn` en lugar de `in`** para comprobar la subcategoría: `"constructor" in {}` da `true`, porque `in` también mira propiedades heredadas, y un atacante podría mandar `subcategory: "constructor"`. Lo cubre un test.
- La ficha se muestra con `{{ }}` de Handlebars, que escapa el HTML. Un valor como `<img src=x onerror=...>` aparece como texto; también lo cubre un test.
- La API sigue aceptando solo los campos conocidos (`pickProductFields`): `specs` pasa por `cleanSpecs` y nada más se guarda tal cual llega.

### Productos existentes y seed

- Los campos nuevos son **opcionales** en el modelo: los productos cargados antes (incluidos los de Atlas) siguen viéndose; la página simplemente no muestra la ficha.
- El catálogo de ejemplo (`src/data/products.js`) ahora tiene marca Redragon, subcategoría, modelo, garantía y una ficha parcial con datos conocidos de cada modelo.
- **`seedProducts` cambió:** antes hacía `$set` de todo el producto y, si se volvía a correr, pisaba el precio y el stock que el administrador había cambiado. Ahora usa `$set` solo para los datos de catálogo (marca, subcategoría, modelo, garantía, ficha) y `$setOnInsert` para el resto. Volver a correr `npm run seed` contra Atlas completa las fichas sin tocar precios ni stock.

### Cómo se muestra

`specSheet` devuelve solo las secciones que tienen algún dato y formatea los valores: números con separador de miles de Argentina (`26.000`), unidad al final (`63 g`) y `Sí`/`No` en los booleanos. La vista usa `<dl>` (lista de definiciones), el elemento semántico para pares etiqueta-valor, que los lectores de pantalla leen como "DPI máximo: 26.000". Las secciones se acomodan en una, dos o tres columnas según el ancho, con `grid` y `auto-fit`.

### Límite conocido

El formulario del panel todavía no muestra subcategoría, marca ni ficha: por ahora esos datos se cargan por la API o el seed. Cambiar la categoría de un producto con subcategoría desde el panel da un error claro, porque el formulario aún no puede enviar la nueva.

### Tests

`test/catalog.test.js` (13 casos): coherencia de la definición (sin claves repetidas, tipos válidos), que los productos de ejemplo cumplan su ficha, conversión y omisión de vacíos, rechazo de campos ajenos, tipos y opciones, nombres heredados, formato de la ficha, altas y ediciones por la API (incluido el cambio de categoría), la página del producto, productos viejos sin ficha, escapado de HTML y el seed que no pisa precio ni stock.

---

## Partes anteriores (resumen)

| Cuándo | Qué | Dónde | Idea principal |
|---|---|---|---|
| 18/11/2026 | Destacado elegido desde el panel y contador de vistas | `routes/views.route.js` (`pickHero`, `countView`), `routes/products.route.js` (`keepOnlyFeatured`) | Un destacado a la vez; si no hay, el más visto y después el más caro. Una vista por visitante cada 24 h con una cookie de ids vistos, sin contar administradores ni bots. La API pública no expone las vistas |
| 11/11 y 17/11/2026 | Seguridad de cuentas | `public/js/passwordPolicy.js`, `utils/loginLimiter.js`, `models/revokedToken.model.js` | Contraseñas con mayúscula, minúscula, número y símbolo, sin palabras comunes ni datos personales y con un máximo de 72 bytes (lo que procesa bcrypt). Límite de intentos por IP y cuenta. Cerrar sesión revoca el token con una lista que vence sola (índice TTL) |
| 17/11/2026 | Cabeceras de seguridad y salud | `middlewares/securityHeaders.js`, `/api/health` | Política de contenido sin scripts en línea, protección contra clickjacking y HSTS en producción, sin sumar dependencias. Render usa `/api/health` para saber cuándo una versión está lista |
| 11/11/2026 | Subida de imágenes | `utils/uploader.js` | Solo administradores, PNG/JPG/WebP hasta 2 MB, nombre generado por el servidor y firma del archivo verificada leyendo sus primeros bytes |
| 6/11/2026 | Checkout | `services/orders.service.js` | El carrito se toma y se vacía en una sola operación (un doble clic no duplica la orden) y el stock se descuenta con la condición en la misma operación (la última unidad no se vende dos veces) |
| 17/11/2026 | Validación de productos | `utils/productInput.js` | Solo se guardan los campos esperados, con su tipo. Los operadores de MongoDB que lleguen del cliente se toman como texto (`sanitizeFilter`) |
