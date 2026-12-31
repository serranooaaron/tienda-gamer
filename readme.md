# Tienda Gamer

[![Tests](https://github.com/serranooaaron/tienda-gamer/actions/workflows/tests.yml/badge.svg)](https://github.com/serranooaaron/tienda-gamer/actions/workflows/tests.yml)

E-commerce de periféricos gamer con API REST, vistas renderizadas en el servidor y persistencia en MongoDB.

Parte de la entrega final del curso de Backend (Coderhouse, comisión 86215; los primeros commits de este repo son esa entrega) y le suma una interfaz completa, cuentas de usuario y seguridad.

## Tecnologías

- Node.js + Express 5
- Express-Handlebars (vistas) + JavaScript sin frameworks en el navegador
- MongoDB + Mongoose 9 (`mongoose-paginate-v2`)
- JWT + bcrypt + cookies `httpOnly` para la autenticación
- Mocha + Chai + Supertest para los tests

## Funcionalidades

**Para clientes**
- Inicio con destacado que rota, cinta de destacados en movimiento, banner "Armá tu PC" y categorías con su filtro (por ejemplo, motherboards AM5)
- Botón de arrepentimiento: el cliente revoca una compra y recibe un número de trámite; la tienda recibe un aviso, registra la devolución del pago y el stock vuelve; páginas de términos y garantía
- Catálogo con búsqueda sin distinguir acentos y sugerencias mientras se escribe, filtro por categoría, solo con stock, orden por precio o por puntaje y paginación
- Detalle de producto con selector de cantidad limitado al stock y productos relacionados
- Historial de precios: "Bajó de precio" con el precio anterior solo si rigió una semana o más, y gráfico de los últimos 90 días
- Cuotas sin interés configurables desde el panel (apagadas de fábrica)
- Registro e ingreso; el carrito queda guardado en la cuenta
- Carrito con cambio de cantidades, quitar productos y vaciar, con totales al instante
- Checkout con revisión de la compra, orden con número propio y descuento de stock
- Direcciones guardadas: hasta 5 por cuenta, para elegir una al comprar sin volver a escribirla
- Pago con Mercado Pago o por transferencia bancaria: la tienda muestra la cuenta, el comprador manda el comprobante y/o el número de operación, y ventas confirma el pago antes de despachar
- Página "Mis compras" con el historial y el detalle de cada orden
- Cupones de descuento: el administrador los crea (porcentaje o monto fijo, compra mínima, vigencia y usos) y el comprador los aplica en el checkout, una vez por cuenta
- Favoritos: un corazón en cada producto, la página "Mis favoritos" y un email cuando un favorito baja de precio o vuelve a tener stock
- Reseñas de compradores: puntaje de 1 a 5 y comentario de quienes compraron y recibieron el producto, con el promedio en el catálogo y en el detalle, y un email que invita a opinar cuando la compra se entrega

**Roles**
- **Comprador:** compra, ve sus compras y pide el arrepentimiento.
- **Ventas y despacho:** ve todas las ventas y el detalle de cada compra, y despacha los envíos (`/admin/ventas`, `/admin/envios`). No toca productos, precios ni ajustes.
- **Administrador general** (`/admin`): todo lo anterior, más el catálogo, las cuotas, las tarifas de envío y quién tiene el rol de ventas (`/admin/usuarios`, con historial de cambios). Se crea con `npm run seed`.

**Para el administrador general** (`/admin`)
- Resumen del catálogo (productos, unidades, sin stock, pausados)
- Stock bajo: lista de productos con 3 unidades o menos y email al administrador cuando uno entra en esa lista
- Alta, edición, borrado y pausa de productos
- Fotos de productos: elegirlas, arrastrarlas, pegarlas o traerlas de un link de otro sitio; el panel las achica a 1200 px en WebP y se guardan en la base (o se usa el link tal cual)
- Datos de la cuenta para transferencias: se cambian con la contraseña y un link de confirmación por email, y cada cambio avisa a todos los administradores

## Seguridad

- Contraseñas con bcrypt; el hash nunca sale de la base (`select: false`)
- Sesión con JWT en cookie `httpOnly` + `SameSite=Lax` (`Secure` en producción)
- Crear, editar y borrar productos: solo administradores
- Cada carrito solo puede ser leído o modificado por su dueño
- El precio y el total de una compra se calculan en el servidor; cada usuario solo ve sus órdenes
- El stock se descuenta en una operación atómica: la última unidad no se vende dos veces y un doble clic no duplica la compra
- No se puede agregar más unidades que el stock disponible
- Búsquedas con texto escapado en `$regex` (evita ReDoS)
- Mismo mensaje para email inexistente o contraseña incorrecta
- Límite de intentos: 5 logins fallidos por cuenta y conexión cada 15 minutos, y hasta 10 registros por conexión por hora
- Operadores de MongoDB enviados por el cliente se toman como texto (`sanitizeFilter`)
- Cabeceras de seguridad: política de contenido sin scripts en línea, protección contra clickjacking y HSTS en producción
- Fotos subidas: solo administradores, tipo y medidas comprobados con los bytes del archivo, y los links de otros sitios se traen solo desde direcciones públicas (sin acceso a la red interna)
- Redirección tras el login solo a rutas internas

## Ejecución local

```bash
npm install
```

**Sin base de datos (recomendado para probar):** levanta MongoDB en memoria con productos y dos cuentas de prueba (las contraseñas se generan en cada arranque y aparecen en la consola). Los datos se borran al cerrar.

```bash
npm run dev:memory
```

**Con MongoDB Atlas:** copia `.env.example` a `.env`, completa las variables y carga los datos iniciales.

```bash
npm run seed
```

```bash
npm run dev
```

La app queda en http://localhost:8081.

## Tests

Tests de integración de la API y las vistas con Mocha, Chai y Supertest. Corren contra MongoDB en memoria, sin tocar ninguna base real.

```bash
npm test
```

Cubren sesiones, permisos de administrador, carritos por usuario, compras, límites de stock, compras simultáneas, escapado de datos en las vistas y redirecciones.

### Punta a punta (Playwright)

El recorrido de compra completo en un navegador real, en escritorio y en celular:
- registro y confirmación del email;
- carrito, checkout y pago;
- la compra pagada, el email de confirmación y "Mis compras";
- la venta en el panel del administrador.

Corre contra un servidor de prueba con la base en memoria, y Mercado Pago y los emails reemplazados por versiones locales: nunca toca Atlas, Mercado Pago ni Brevo.

```bash
npx playwright install chromium   # una sola vez: descarga el navegador
npm run test:e2e
```

## Variables de entorno

| Variable | Descripción |
|---|---|
| `URI_MONGODB` | Cadena de conexión de MongoDB; puede ser la que copia Atlas, sin nombre de base |
| `DB_NAME` | Opcional: nombre de la base (por defecto `tienda-gamer`). Así varias apps pueden compartir el mismo clúster sin mezclar datos |
| `JWT_SECRET` | Clave larga y aleatoria para firmar los tokens |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Opcional: cuenta administradora que crea `npm run seed` |
| `PORT` | Puerto (por defecto 8081) |
| `NODE_ENV` | `production` activa la cookie `Secure` y HSTS |
| `TRUST_PROXY` | Saltos de proxy delante de la app (en Render, `1`) para que el límite de intentos vea la IP real |

## Deploy en Render

El repo trae un [`render.yaml`](render.yaml): en Render, **New > Blueprint** y elegir este repositorio.

1. En MongoDB Atlas, crear un usuario con rol `readWrite` solo sobre la base `tienda-gamer` y copiar la cadena `mongodb+srv://`.
2. Varias apps pueden usar el mismo clúster: cada una guarda en su propia base (`tienda-gamer` en esta).
3. En Render, cargar `URI_MONGODB` con esa cadena (el resto de las variables las define el Blueprint; `JWT_SECRET` se genera solo).
4. Render usa `/api/health` para saber cuándo la versión nueva está lista.

A tener en cuenta:
- En el plan gratuito el servicio se duerme tras 15 minutos sin visitas: la primera carga tarda unos segundos.
- Render no tiene IP fija en ese plan, así que Atlas queda abierto a `0.0.0.0/0`; lo compensa un usuario de mínimo privilegio con contraseña larga.

## Vistas

| Ruta | Descripción |
|---|---|
| `/` | Inicio |
| `/products` | Catálogo con filtros |
| `/products/:pid` | Detalle de producto |
| `/cart` | Carrito del usuario (requiere sesión) |
| `/checkout` | Revisión y confirmación de la compra (requiere sesión) |
| `/orders` | Mis compras (requiere sesión) |
| `/perfil` | Mis datos, contraseña y direcciones guardadas (requiere sesión) |
| `/favoritos` | Mis favoritos y sus avisos (requiere sesión) |
| `/orders/:oid` | Detalle de una compra (dueño, ventas o administrador) |
| `/orders/:oid/comprobantes/:rid` | Comprobante de una transferencia (dueño, ventas o administrador) |
| `/login`, `/register` | Ingreso y registro |
| `/admin` | Panel de productos (administrador general) |
| `/admin/ventas`, `/admin/envios` | Ventas y despacho (ventas o administrador) |
| `/admin/cupones` | Cupones de descuento (administrador general) |
| `/admin/usuarios` | Usuarios y roles (administrador general) |

## API

| Método | Ruta | Acceso |
|---|---|---|
| `POST` | `/api/sessions/register` · `/login` · `/logout` | Público |
| `GET` | `/api/sessions/current` | Con sesión |
| `GET` | `/api/products` · `/api/products/:pid` · `/api/products/:pid/stock` (solo el stock, sin caché). La lista acepta `?sort=asc`, `desc` (precio) o `rating` (puntaje) | Público |
| `GET` | `/api/products/suggest?q=` (sugerencias del buscador) | Público |
| `POST` `PUT` `DELETE` | `/api/products` | Administrador |
| `POST` | `/api/products/images` (subir una foto ya achicada) · `/api/products/images/fetch` (traerla de un link) | Administrador |
| `DELETE` | `/api/products/images/:iid` (borrar una foto sin uso) | Administrador |
| `POST` | `/api/carts` (devuelve el carrito propio) | Con sesión |
| `GET` `PUT` `DELETE` | `/api/carts/:cid` y `/api/carts/:cid/products/:pid` | Dueño del carrito |
| `POST` `GET` | `/api/orders` (compra el carrito propio, con `saveAddress: true` guarda la dirección; lista las compras propias) | Con sesión |
| `GET` `POST` | `/api/addresses` (direcciones guardadas propias) | Con sesión |
| `PUT` `DELETE` | `/api/addresses/:aid` · `/api/addresses/:aid/principal` (cambiar, borrar o elegir la principal) | Dueño de la dirección |
| `GET` | `/api/favorites` (los favoritos propios) | Con sesión |
| `POST` `DELETE` `PATCH` | `/api/favorites/:pid` (guardar, quitar, `{ notify }` para los avisos) | Con sesión |
| `GET` | `/api/products/:pid/reviews?page=1` (reseñas de un producto) | Público |
| `PUT` `DELETE` | `/api/products/:pid/reviews` (dejar, cambiar o borrar la reseña propia) | Quien compró y recibió el producto |
| `PATCH` | `/api/products/:pid/reviews/:rid` (`{ hidden }`: ocultar o volver a mostrar) | Administrador |
| `GET` | `/api/orders/:oid` | Dueño de la compra, ventas o administrador |
| `PATCH` | `/api/orders/:oid/shipping` (avanzar el envío) | Ventas o administrador |
| `POST` | `/api/orders/:oid/transfer` (comprobante y/o número de operación, multipart) | Dueño de la compra |
| `POST` | `/api/orders/:oid/transfer/confirm` · `/transfer/reject` | Ventas o administrador |
| `GET` `POST` `PUT` | `/api/settings/bank` · `/bank/change` · `/bank/confirm` · `/bank/enabled` (datos para transferir) | Administrador general |
| `PATCH` | `/api/users/:uid/role` (dar o quitar el rol de ventas) | Administrador general |
| `POST` | `/api/coupons/check` (cuánto descuenta un cupón sobre el carrito propio) | Con sesión |
| `GET` `POST` `PATCH` | `/api/coupons` · `/api/coupons/:id` (`{ active }`) | Administrador general |
| `GET` `PUT` | `/api/settings/payments` (cuotas sin interés) | Administrador |
| `POST` | `/api/orders/:oid/arrepentimiento` (botón de arrepentimiento) | Dueño de la compra |
| `POST` | `/api/orders/:oid/arrepentimiento/devolucion` (`{ credited, operationNumber }`: registrar la transferencia devuelta, o que nunca se acreditó) | Ventas o administrador |
| `GET` | `/api/health` | Público |
