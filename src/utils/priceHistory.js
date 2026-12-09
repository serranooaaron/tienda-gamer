// Historial de precios: cada producto guarda sus precios con la fecha desde la que rigen
// (el último es el actual). Con eso la tienda muestra "antes $X" solo cuando es verdad y
// dibuja cómo cambió el precio en los últimos 90 días.

const DAY_MS = 24 * 60 * 60 * 1000;

// Cambios que se conservan por producto: alcanza para varios meses de cambios frecuentes
// y el documento no crece sin límite.
export const PRICE_HISTORY_MAX = 60;
// "Antes $X" solo si ese precio rigió al menos una semana y la baja fue en el último mes.
export const MIN_PREVIOUS_DAYS = 7;
export const RECENT_DROP_DAYS = 30;
export const CHART_DAYS = 90;

const time = (value) => new Date(value).getTime();

export const priceEntry = (price, from = new Date()) => ({ price, from });

// Un producto cargado antes del historial no tiene entradas: su precio actual rige, como mínimo,
// desde su última modificación. Es la fecha más tardía posible, así que nunca exagera cuánto
// tiempo estuvo un precio.
const legacyEntry = (product, fallback) => priceEntry(product.price, product.updatedAt ?? product.createdAt ?? fallback);

// Lo que hay que agregar al historial si el precio cambia (null si no cambia).
export const priceChangeUpdate = (current, newPrice, now = new Date()) => {
  if (newPrice === undefined || newPrice === null || Number(newPrice) === current.price) return null;
  const entries = current.priceHistory?.length ? [] : [legacyEntry(current, now)];
  entries.push(priceEntry(Number(newPrice), now));
  return { $push: { priceHistory: { $each: entries, $slice: -PRICE_HISTORY_MAX } } };
};

// Baja de precio real: el precio anterior rigió 7 días o más, la baja fue en los últimos
// 30 días y el porcentaje es de al menos 1 %. Si el historial no coincide con el precio
// actual (por ejemplo, un dato cargado a mano en la base), no se muestra nada.
export const priceDrop = (product, now = new Date()) => {
  const history = product?.priceHistory ?? [];
  if (history.length < 2) return null;
  const current = history.at(-1);
  const previous = history.at(-2);
  if (current.price !== product.price || !(previous.price > current.price)) return null;
  if (time(current.from) - time(previous.from) < MIN_PREVIOUS_DAYS * DAY_MS) return null;
  if (time(now) - time(current.from) > RECENT_DROP_DAYS * DAY_MS) return null;
  const percent = Math.round((1 - current.price / previous.price) * 100);
  if (percent < 1) return null;
  return { previousPrice: previous.price, percent, since: new Date(current.from) };
};

// Gráfico escalonado de los últimos 90 días, en coordenadas de un viewBox fijo.
// Devuelve null si no hubo cambios en ese período (la vista lo dice con texto).
const WIDTH = 600;
const HEIGHT = 180;
const PAD = { top: 16, right: 12, bottom: 16, left: 12 };
// Margen debajo del precio más bajo, para que su tramo no se confunda con el piso del gráfico.
const LOW_MARGIN = 0.35;

export const priceChart = (product, now = new Date(), days = CHART_DAYS) => {
  const history = (product?.priceHistory?.length ? product.priceHistory : []).map((entry) => ({ price: entry.price, from: time(entry.from) }));
  const end = time(now);
  const start = end - days * DAY_MS;
  const changesInWindow = history.filter((entry) => entry.from > start);
  if (!history.length || !changesInWindow.length || history.length < 2) {
    // Se sabe que no cambió en 90 días solo si el precio actual ya regía hace 90 días.
    const knownStable = history.length > 0 && history.at(-1).from <= start;
    return { changed: false, knownStable };
  }

  // El gráfico arranca hace 90 días, o cuando se cargó el producto si es más nuevo.
  const before = history.filter((entry) => entry.from <= start).at(-1);
  const from = before ? start : history[0].from;
  const steps = [...(before ? [{ price: before.price, from: start }] : []), ...changesInWindow];
  if (!before) steps[0] = { ...steps[0], from };

  const prices = steps.map((step) => step.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min || max || 1;
  const floor = min - span * LOW_MARGIN;
  const x = (t) => PAD.left + ((t - from) / (end - from || 1)) * (WIDTH - PAD.left - PAD.right);
  const y = (price) => PAD.top + (1 - (price - floor) / (max - floor)) * (HEIGHT - PAD.top - PAD.bottom);
  const round = (value) => Math.round(value * 10) / 10;

  let path = `M${round(x(steps[0].from))} ${round(y(steps[0].price))}`;
  for (const step of steps.slice(1)) path += ` H${round(x(step.from))} V${round(y(step.price))}`;
  path += ` H${round(x(end))}`;
  const area = `${path} V${HEIGHT - PAD.bottom} H${round(x(steps[0].from))} Z`;

  const lowest = steps.reduce((best, step) => (step.price < best.price ? step : best));
  return {
    changed: true,
    width: WIDTH,
    height: HEIGHT,
    path,
    area,
    last: { x: round(x(end)), y: round(y(steps.at(-1).price)) },
    min,
    max,
    from: new Date(from),
    lowest: { price: lowest.price, from: new Date(lowest.from) },
    // Los cambios del período, del más nuevo al más viejo, para leerlos como lista.
    changes: steps.map((step) => ({ price: step.price, from: new Date(step.from) })).reverse(),
  };
};
