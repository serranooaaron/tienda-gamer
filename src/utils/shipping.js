// Envíos: formas de entrega, zonas por provincia, costo y validación de los datos del comprador.
// Las tarifas son propias de la tienda (se editan en el panel); cada transportista queda
// identificado por su id, así una cotización por API se puede sumar después sin cambiar las órdenes.

export const ZONES = [
  { id: "caba", label: "CABA" },
  { id: "pba", label: "Provincia de Buenos Aires" },
  { id: "interior", label: "Resto del país" },
];
export const ZONE_IDS = ZONES.map((zone) => zone.id);

// Las 24 jurisdicciones, con la zona de tarifa de cada una.
export const PROVINCES = [
  ["caba", "Ciudad Autónoma de Buenos Aires", "caba"],
  ["buenos-aires", "Buenos Aires", "pba"],
  ["catamarca", "Catamarca"], ["chaco", "Chaco"], ["chubut", "Chubut"], ["cordoba", "Córdoba"],
  ["corrientes", "Corrientes"], ["entre-rios", "Entre Ríos"], ["formosa", "Formosa"], ["jujuy", "Jujuy"],
  ["la-pampa", "La Pampa"], ["la-rioja", "La Rioja"], ["mendoza", "Mendoza"], ["misiones", "Misiones"],
  ["neuquen", "Neuquén"], ["rio-negro", "Río Negro"], ["salta", "Salta"], ["san-juan", "San Juan"],
  ["san-luis", "San Luis"], ["santa-cruz", "Santa Cruz"], ["santa-fe", "Santa Fe"],
  ["santiago-del-estero", "Santiago del Estero"], ["tierra-del-fuego", "Tierra del Fuego"], ["tucuman", "Tucumán"],
].map(([id, name, zone = "interior"]) => ({ id, name, zone }));
const provinceById = new Map(PROVINCES.map((province) => [province.id, province]));

export const CARRIERS = {
  "correo-argentino": { name: "Correo Argentino", site: "https://www.correoargentino.com.ar/" },
  andreani: { name: "Andreani", site: "https://www.andreani.com/" },
};

// kind: "domicilio" pide la dirección completa; "sucursal", la localidad y el código postal
// (el paquete va a la sucursal del correo más cercana); "retiro", solo quién retira.
// days: días hábiles desde que se despacha, para estimar la llegada.
export const SHIPPING_METHODS = [
  { id: "correo-domicilio", carrier: "correo-argentino", label: "Correo Argentino a domicilio", kind: "domicilio", days: [3, 6] },
  { id: "correo-sucursal", carrier: "correo-argentino", label: "Correo Argentino a sucursal", kind: "sucursal", days: [3, 6] },
  { id: "andreani-domicilio", carrier: "andreani", label: "Andreani a domicilio", kind: "domicilio", days: [2, 5] },
  { id: "retiro-local", carrier: null, label: "Retiro en el local", kind: "retiro", days: [1, 2] },
];
export const METHOD_IDS = SHIPPING_METHODS.map((method) => method.id);
export const methodById = (id) => SHIPPING_METHODS.find((method) => method.id === id) ?? null;

// Estados del envío. "pendiente" mientras la compra no se paga; al pagarse pasa a "preparando".
export const SHIPPING_STATUSES = ["pendiente", "preparando", "despachado", "listo-para-retirar", "entregado"];
// Los productos ya salieron de la tienda: para devolverlos, primero tienen que volver.
export const wasDispatched = (order) => ["despachado", "entregado"].includes(order.shipping?.status);

export class ShippingInputError extends Error {
  constructor(message, field = null) {
    super(message);
    this.field = field;
  }
}

const DELIVERY_FIELDS = ["name", "phone", "street", "number", "floor", "city", "province", "postalCode", "notes"];
const FIELDS = ["method", ...DELIVERY_FIELDS];
const ADDRESS_FIELDS = ["label", ...DELIVERY_FIELDS];
// Código postal de 4 dígitos o CPA (letra de provincia + 4 dígitos + 3 letras).
const POSTAL_CODE = /^(\d{4}|[A-Z]\d{4}[A-Z]{3})$/;
const PHONE = /^\+?[\d\s()-]{8,20}$/;

const text = (input, field, { label, min = 1, max, required = true }) => {
  const value = input[field];
  if (value === undefined || value === null || value === "") {
    if (required) throw new ShippingInputError(`Completá ${label}`, field);
    return "";
  }
  if (typeof value !== "string") throw new ShippingInputError(`${label[0].toUpperCase()}${label.slice(1)} tiene que ser texto`, field);
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length < min) {
    if (required) throw new ShippingInputError(`Completá ${label}`, field);
    return "";
  }
  if (clean.length > max) throw new ShippingInputError(`${label[0].toUpperCase()}${label.slice(1)} puede tener hasta ${max} caracteres`, field);
  return clean;
};

const checkFields = (input, fields) => {
  const extra = Object.keys(input).filter((key) => !fields.includes(key));
  if (extra.length) throw new ShippingInputError(`Campos desconocidos: ${extra.join(", ")}`);
};

const readContact = (input) => {
  const contact = {
    name: text(input, "name", { label: "el nombre de quien recibe", min: 3, max: 80 }),
    phone: text(input, "phone", { label: "un teléfono", max: 20 }),
  };
  if (!PHONE.test(contact.phone) || contact.phone.replace(/\D/g, "").length < 8) {
    throw new ShippingInputError("Escribí un teléfono con código de área, solo números", "phone");
  }
  return contact;
};

const readNotes = (input) => text(input, "notes", { label: "las indicaciones", max: 200, required: false });

// Localidad y código postal; con withStreet, también calle, altura y piso.
const readAddress = (input, { withStreet }) => {
  const province = provinceById.get(input.province);
  if (!province) throw new ShippingInputError("Elegí la provincia", "province");
  const postalCode = text(input, "postalCode", { label: "el código postal", max: 8 }).toUpperCase().replace(/\s/g, "");
  if (!POSTAL_CODE.test(postalCode)) throw new ShippingInputError("El código postal tiene 4 números (o el formato B1234ABC)", "postalCode");
  const address = {
    city: text(input, "city", { label: "la localidad", min: 2, max: 60 }),
    province: province.id,
    postalCode,
  };
  if (withStreet) {
    address.street = text(input, "street", { label: "la calle", min: 2, max: 80 });
    address.number = text(input, "number", { label: "la altura", max: 10 });
    address.floor = text(input, "floor", { label: "el piso o departamento", max: 20, required: false });
  }
  return { address, zone: province.zone };
};

// Lee la forma de entrega y los datos del comprador. Solo acepta los campos esperados, como
// texto, y devuelve únicamente los que pide esa forma de entrega.
export const readShippingInput = (body) => {
  const input = body?.shipping;
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ShippingInputError("Elegí cómo querés recibir la compra", "method");
  checkFields(input, FIELDS);

  const method = methodById(input.method);
  if (!method) throw new ShippingInputError("Elegí cómo querés recibir la compra", "method");

  const contact = readContact(input);
  const notes = readNotes(input);
  if (method.kind === "retiro") return { method, contact, address: null, notes, zone: null };
  return { method, contact, notes, ...readAddress(input, { withStreet: method.kind === "domicilio" }) };
};

// Lee una dirección para guardar en la cuenta, con las mismas reglas que el checkout: lo que
// se guarda siempre sirve después para comprar.
export const readSavedAddress = (input) => {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ShippingInputError("Completá la dirección");
  checkFields(input, ADDRESS_FIELDS);
  const label = text(input, "label", { label: "el nombre de la dirección", max: 30, required: false });
  const contact = readContact(input);
  const { address } = readAddress(input, { withStreet: true });
  return { label, ...contact, ...address, notes: readNotes(input) };
};

// Costo de una forma de entrega para una zona, con los ajustes del panel. El envío gratis
// aplica a todas las formas cuando el subtotal llega al monto configurado.
export const shippingCost = (method, zone, subtotal, settings) => {
  if (method.kind === "retiro") return 0;
  if (settings.freeFrom > 0 && subtotal >= settings.freeFrom) return 0;
  return settings.methods[method.id]?.rates?.[zone] ?? null;
};

export const provinceName = (id) => provinceById.get(id)?.name ?? "";

// Una línea legible de la dirección guardada, para vistas y emails.
export const formatAddress = (address) => {
  if (!address) return "";
  const street = address.street ? `${address.street} ${address.number}${address.floor ? `, ${address.floor}` : ""}, ` : "";
  return `${street}${address.city} (${address.postalCode}), ${provinceName(address.province)}`;
};

// Suma días hábiles (lunes a viernes) a una fecha. Sin feriados: es una estimación.
export const addBusinessDays = (from, days) => {
  const date = new Date(from);
  let left = days;
  while (left > 0) {
    date.setUTCDate(date.getUTCDate() + 1);
    const weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6) left -= 1;
  }
  return date;
};
