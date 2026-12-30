import mongoose from "mongoose";
import { METHOD_IDS, SHIPPING_STATUSES } from "../utils/shipping.js";

export const ORDER_STATUSES = ["pendiente", "por-confirmar", "pagada", "cancelada"];
export const PAYMENT_PROVIDERS = ["mercadopago", "transferencia"];
export const UNUSED_PAYMENT_REASONS = ["compra-cancelada", "pago-duplicado"];

// Cada línea guarda una copia del producto: si después cambia el precio o se borra del
// catálogo, la compra se sigue viendo como se hizo.
const orderItemSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  title: { type: String, required: true },
  thumbnail: { type: String, default: "product.jpg" },
  price: { type: Number, required: true, min: 0 },
  quantity: { type: Number, required: true, min: 1 }
}, { _id: false });

// Envío de la compra: la forma elegida, su costo al momento de comprar y los datos de quien
// recibe. El estado avanza desde el panel: preparando → despachado (o listo para retirar) → entregado.
const shippingEventSchema = new mongoose.Schema({
  status: { type: String, enum: SHIPPING_STATUSES, required: true },
  at: { type: Date, required: true }
}, { _id: false });

const shippingSchema = new mongoose.Schema({
  method: { type: String, enum: METHOD_IDS, required: true },
  label: { type: String, required: true },
  carrier: { type: String, default: null },
  zone: { type: String, default: null },
  cost: { type: Number, required: true, min: 0 },
  contact: {
    name: { type: String, required: true, maxLength: 80 },
    phone: { type: String, required: true, maxLength: 20 }
  },
  // Sin dirección en el retiro en el local; sin calle en el envío a sucursal.
  address: {
    type: new mongoose.Schema({
      street: { type: String, maxLength: 80 },
      number: { type: String, maxLength: 10 },
      floor: { type: String, maxLength: 20 },
      city: { type: String, required: true, maxLength: 60 },
      province: { type: String, required: true },
      postalCode: { type: String, required: true, maxLength: 8 }
    }, { _id: false }),
    default: null
  },
  notes: { type: String, default: "", maxLength: 200 },
  status: { type: String, enum: SHIPPING_STATUSES, default: "pendiente" },
  trackingNumber: { type: String, default: null, maxLength: 40 },
  events: { type: [shippingEventSchema], default: [] }
}, { _id: false });

const orderSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  items: {
    type: [orderItemSchema],
    validate: (items) => items.length > 0
  },
  // Productos sin el envío. El total ya incluye el envío y es lo que cobra Mercado Pago.
  // Las compras anteriores a los envíos no tienen subtotal ni envío ("a coordinar").
  subtotal: { type: Number, min: 0 },
  // Cupón aplicado: el código, su tipo y valor al comprar, y cuánto descontó de los productos.
  // El total ya lo tiene restado: total = subtotal − descuento + envío.
  discount: {
    type: new mongoose.Schema({
      coupon: { type: mongoose.Schema.Types.ObjectId, ref: "Coupon", required: true },
      code: { type: String, required: true },
      kind: { type: String, required: true },
      value: { type: Number, required: true, min: 0 },
      amount: { type: Number, required: true, min: 0 },
    }, { _id: false }),
    default: null,
  },
  total: { type: Number, required: true, min: 0 },
  shipping: { type: shippingSchema, default: null },
  // "pendiente" hasta que Mercado Pago confirma el pago. Con transferencia, pasa a
  // "por-confirmar" cuando el comprador manda el comprobante, y a "pagada" cuando ventas o el
  // administrador ve la plata en la cuenta. Las órdenes creadas antes de los pagos no tienen
  // este campo: se muestran como compras de demostración.
  status: { type: String, enum: ORDER_STATUSES, default: "pendiente" },
  // Datos del pago tal como los informa la API de Mercado Pago (nunca los de la URL).
  payment: {
    // Cómo paga: "mercadopago" o "transferencia". Las compras anteriores no lo tienen y son de Mercado Pago.
    provider: { type: String, enum: PAYMENT_PROVIDERS, default: null },
    preferenceId: { type: String, default: null },
    id: { type: String, default: null },
    status: { type: String, default: null },
    statusDetail: { type: String, default: null },
    method: { type: String, default: null },
    updatedAt: { type: Date, default: null }
  },
  // Pagos de Mercado Pago aprobados que esta compra no usó (ya estaba cancelada o pagada con otro)
  // y hay que devolver. Ver services/unusedPayments.service.js.
  unusedPayments: {
    type: [new mongoose.Schema({
      id: { type: String, required: true },
      amount: { type: Number, required: true, min: 0 },
      method: { type: String, default: null },
      reason: { type: String, enum: UNUSED_PAYMENT_REASONS, required: true },
      status: { type: String, enum: ["por-reintegrar", "reintegrado"], required: true },
      receivedAt: { type: Date, required: true },
      refundedAt: { type: Date, default: null },
    }, { _id: false })],
    default: [],
  },
  // Por qué y cuándo se canceló: "vencida" (nadie la pagó a tiempo) o el estado del pago
  // que la deshizo ("pago refunded", "pago cancelled"...).
  cancelReason: { type: String, default: null },
  cancelledAt: { type: Date, default: null },
  // Transferencia: los datos de la cuenta que vio el comprador (copia, por si después cambian),
  // el plazo para mandar el comprobante, lo que mandó y la revisión de la tienda.
  transfer: {
    type: new mongoose.Schema({
      bank: {
        holder: String, bankName: String, cbu: String, alias: String, cuit: String,
      },
      deadline: { type: Date, required: true },
      operationNumber: { type: String, default: null, maxLength: 30 },
      receipts: {
        type: [new mongoose.Schema({
          receipt: { type: mongoose.Schema.Types.ObjectId, ref: "Receipt", required: true },
          contentType: { type: String, required: true },
          size: { type: Number, required: true },
          sha256: { type: String, required: true },
          uploadedAt: { type: Date, required: true },
        }, { _id: false })],
        default: [],
      },
      submittedAt: { type: Date, default: null },
      // Otras compras con el mismo número de operación o el mismo archivo: aviso para quien revisa.
      duplicates: { type: [String], default: [] },
      reviewedAt: { type: Date, default: null },
      reviewedByEmail: { type: String, default: null },
      rejectReason: { type: String, default: null, maxLength: 300 },
    }, { _id: false }),
    default: null,
  },
  // Botón de arrepentimiento: número de trámite, cuándo se pidió y el motivo (opcional).
  // refund: cómo se resolvió la devolución del pago. credited es false cuando la transferencia
  // nunca se acreditó; reference es el número de la transferencia de vuelta o del pago de Mercado
  // Pago; byEmail, quién la registró (null si la avisó Mercado Pago).
  withdrawal: {
    code: { type: String, default: null },
    requestedAt: { type: Date, default: null },
    reason: { type: String, default: null, maxLength: 500 },
    refund: {
      type: new mongoose.Schema({
        at: { type: Date, required: true },
        credited: { type: Boolean, required: true },
        amount: { type: Number, required: true, min: 0 },
        reference: { type: String, default: null, maxLength: 30 },
        byEmail: { type: String, default: null },
      }, { _id: false }),
      default: null,
    },
  }
}, { timestamps: true });

// Un número de trámite no se repite (solo cuenta en las compras que lo tienen).
orderSchema.index({ "withdrawal.code": 1 }, { unique: true, partialFilterExpression: { "withdrawal.code": { $type: "string" } } });

// Arrepentimientos por resolver del panel de ventas, los más viejos primero.
orderSchema.index({ "withdrawal.requestedAt": 1 }, { partialFilterExpression: { "withdrawal.code": { $type: "string" } } });

// "Mis compras": las órdenes de un usuario, de la más nueva a la más vieja.
orderSchema.index({ user: 1, createdAt: -1 });
// Vencimiento: las órdenes pendientes más viejas que el plazo de reserva. También sirve al
// panel de ventas cuando filtra por estado y período.
orderSchema.index({ status: 1, createdAt: 1 });
// Panel de ventas sin filtro de estado: compras de un período, de la más nueva a la más vieja.
orderSchema.index({ createdAt: -1 });
// Un número de operación de transferencia se busca en otras compras al recibir el comprobante.
orderSchema.index({ "transfer.operationNumber": 1 }, { partialFilterExpression: { "transfer.operationNumber": { $type: "string" } } });
// Y el mismo archivo, por su huella, en los comprobantes de otras compras.
orderSchema.index({ "transfer.receipts.sha256": 1 }, { partialFilterExpression: { "transfer.receipts.sha256": { $type: "string" } } });
// Cola de despacho del panel: compras pagadas con el envío en un estado, las más viejas primero.
orderSchema.index({ status: 1, "shipping.status": 1, createdAt: 1 });
// Pagos para reintegrar del panel de ventas: solo entran al índice las compras que tienen alguno.
orderSchema.index({ "unusedPayments.status": 1, createdAt: 1 }, { partialFilterExpression: { "unusedPayments.status": "por-reintegrar" } });

const Order = mongoose.model("Order", orderSchema);

export default Order;
