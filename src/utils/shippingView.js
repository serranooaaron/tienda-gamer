// Datos de envío listos para las vistas: opciones del checkout y seguimiento de una compra.
import {
  CARRIERS, PROVINCES, SHIPPING_METHODS, ZONE_IDS, addBusinessDays, formatAddress, methodById, shippingCost,
} from "./shipping.js";

const dayParts = new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Argentina/Buenos_Aires" });
// "jueves 17 de diciembre" (Intl pone una coma después del día de la semana).
const dayFormat = {
  format: (date) => {
    const part = Object.fromEntries(dayParts.formatToParts(date).map(({ type, value }) => [type, value]));
    return `${part.weekday} ${part.day} de ${part.month}`;
  },
};
const daysText = ([min, max]) => (min === max ? `${min} día hábil` : `${min} a ${max} días hábiles`);

// Opciones del checkout. El costo por zona va en el HTML para que el navegador muestre el total
// al elegir la provincia, pero el que vale es el que calcula el servidor al crear la orden.
export const checkoutShipping = ({ settings, subtotal, last }) => {
  const methods = SHIPPING_METHODS.filter((method) => settings.methods[method.id]?.enabled).map((method) => {
    const costs = Object.fromEntries(ZONE_IDS.map((zone) => [zone, shippingCost(method, zone, subtotal, settings)]));
    const values = Object.values(costs).filter((cost) => cost !== null);
    const min = values.length ? Math.min(...values) : 0;
    return {
      ...method,
      carrierName: CARRIERS[method.carrier]?.name ?? null,
      eta: method.kind === "retiro" ? `Listo para retirar en ${daysText(method.days)}` : `Llega en ${daysText(method.days)} desde el despacho`,
      costs,
      fromCost: min,
      sameEverywhere: values.every((cost) => cost === min),
    };
  });
  const previous = last && methods.some((method) => method.id === last.method) ? last : null;
  const freeFrom = settings.freeFrom;
  return {
    methods: methods.map((method) => ({ ...method, checked: previous ? previous.method === method.id : false })),
    provinces: PROVINCES.map((province) => ({ ...province, selected: previous?.address?.province === province.id })),
    // Datos de la última compra para no volver a escribirlos.
    values: {
      name: previous?.contact?.name ?? "",
      phone: previous?.contact?.phone ?? "",
      street: previous?.address?.street ?? "",
      number: previous?.address?.number ?? "",
      floor: previous?.address?.floor ?? "",
      city: previous?.address?.city ?? "",
      postalCode: previous?.address?.postalCode ?? "",
    },
    freeApplies: freeFrom > 0 && subtotal >= freeFrom,
    missingForFree: freeFrom > 0 && subtotal < freeFrom ? freeFrom - subtotal : 0,
    pickup: settings.pickup,
  };
};

const STATUS_LABELS = {
  pendiente: { label: "Esperando el pago", badge: "badge--warn" },
  preparando: { label: "Preparando", badge: "badge--warn" },
  despachado: { label: "En camino", badge: "badge--ok" },
  "listo-para-retirar": { label: "Listo para retirar", badge: "badge--ok" },
  entregado: { label: "Entregado", badge: "badge--ok" },
};

// Insignia corta del envío para "Mis compras" y el panel. Nada si la compra no se pagó.
export const shippingBadge = (order) => {
  if (!order.shipping || order.status !== "pagada") return null;
  return STATUS_LABELS[order.shipping.status] ?? null;
};

// Seguimiento de una compra: los pasos del envío, con su fecha si ya pasaron.
export const orderShipping = (order, settings) => {
  const shipping = order.shipping;
  if (!shipping) return null;
  const method = methodById(shipping.method);
  const pickupFlow = method.kind === "retiro";
  const when = (status) => shipping.events.find((event) => event.status === status)?.at ?? null;
  const paidAt = order.status === "pagada" ? (when("preparando") ?? order.payment?.updatedAt ?? null) : null;
  const flow = ["preparando", pickupFlow ? "listo-para-retirar" : "despachado", "entregado"];
  const reached = order.status === "pagada" ? flow.indexOf(shipping.status) : -1;

  const steps = [
    { label: "Pago aprobado", at: paidAt, done: Boolean(paidAt) },
    { label: "Preparando la compra", at: when("preparando"), done: reached >= 0 },
    { label: pickupFlow ? "Lista para retirar" : `Despachada con ${CARRIERS[shipping.carrier]?.name ?? "el transportista"}`, at: when(flow[1]), done: reached >= 1 },
    { label: pickupFlow ? "Retirada" : "Entregada", at: when("entregado"), done: reached >= 2 },
  ];
  const current = steps.findIndex((step) => !step.done);
  // Sin pagar, el paso actual es el pago ("Falta pagar la compra").
  steps.forEach((step, index) => { step.current = index === current; });

  // Llegada estimada: desde el despacho si ya salió; si no, desde hoy más un día para prepararla.
  let eta = null;
  if (order.status === "pagada" && !pickupFlow && shipping.status !== "entregado") {
    const from = when("despachado") ?? addBusinessDays(new Date(), 1);
    eta = `Llega entre el ${dayFormat.format(addBusinessDays(from, method.days[0]))} y el ${dayFormat.format(addBusinessDays(from, method.days[1]))}`;
  }

  return {
    label: shipping.label,
    cost: shipping.cost,
    kind: method.kind,
    contact: shipping.contact,
    address: formatAddress(shipping.address),
    notes: shipping.notes,
    status: shipping.status,
    badge: shippingBadge(order),
    steps: order.status === "cancelada" ? [] : steps,
    eta,
    tracking: shipping.trackingNumber
      ? { number: shipping.trackingNumber, carrier: CARRIERS[shipping.carrier]?.name, site: CARRIERS[shipping.carrier]?.site }
      : null,
    pickup: pickupFlow ? settings.pickup : null,
  };
};
