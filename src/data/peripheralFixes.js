// Corrección única de los 9 periféricos del catálogo inicial: se habían cargado con precios de
// prueba ($200 a $620) y nombres sin marca ni tildes, y uno con el modelo equivocado (el "Cybill"
// es el H312, no el H510). El seed no la hace porque, a propósito, nunca pisa el precio ni el
// nombre de un producto que ya existe.
//
// Solo toca un producto si sigue exactamente como se cargó (mismo código, nombre y precio): si el
// administrador ya lo cambió desde el panel, lo deja como está. El historial de precios se
// reinicia con el precio nuevo, porque el anterior no era un precio real: sin eso, el gráfico
// mostraría una suba de $540 a $59.990.
import Product from "../models/product.model.js";
import products from "./products.js";
import { priceEntry } from "../utils/priceHistory.js";

// Cómo estaba cada uno (código viejo) y con qué código queda en src/data/products.js.
export const PERIPHERAL_FIXES = [
  { code: "QUASAR-GM200", title: "Microfono Quasar GM200", price: 540 },
  { code: "HITMAN-GW800", title: "Webcam Hitman GW800", price: 310 },
  { code: "KING-M724", title: "Mouse King M724", price: 300 },
  { code: "M601-RGB", title: "Mouse M601RGB", price: 200 },
  { code: "LAMIA2-H320", title: "Auriculares Lamia 2 H320", price: 260 },
  { code: "ARES-H120", title: "Auriculares Ares H120", price: 450 },
  { code: "BLAZAR-GM300", title: "Microfono Blazar GM300", price: 620 },
  { code: "CYBILL-H510", newCode: "CYBILL-H312", title: "Auriculares Cybill H510", price: 410 },
  { code: "KING-PRO-M916", title: "Mouse King Pro M916", price: 480 },
];

const FIXED_FIELDS = ["title", "code", "price", "model", "description"];

// Devuelve qué haría con cada producto; con apply: true, además lo escribe.
export const fixPeripherals = async ({ apply = false, now = new Date() } = {}) => {
  const report = [];
  for (const fix of PERIPHERAL_FIXES) {
    const target = products.find((product) => product.code === (fix.newCode ?? fix.code));
    if (!target) throw new Error(`Falta ${fix.newCode ?? fix.code} en src/data/products.js`);
    const current = await Product.findOne({ code: fix.code }).select("title price").lean();
    if (!current) {
      report.push({ code: fix.code, result: "no está en la base (ya corregido o nunca cargado)" });
      continue;
    }
    if (current.title !== fix.title || current.price !== fix.price) {
      report.push({ code: fix.code, result: "cambiado desde el panel: no se toca" });
      continue;
    }
    const set = Object.fromEntries(FIXED_FIELDS.map((key) => [key, target[key]]));
    set.priceHistory = [priceEntry(target.price, now)];
    if (apply) {
      // El filtro repite nombre y precio: si alguien lo edita entre la lectura y la escritura, no se pisa.
      const { modifiedCount } = await Product.updateOne({ _id: current._id, title: fix.title, price: fix.price }, { $set: set });
      if (!modifiedCount) {
        report.push({ code: fix.code, result: "cambió mientras se corregía: no se toca" });
        continue;
      }
    }
    report.push({ code: fix.code, result: apply ? "corregido" : "se corregiría", title: target.title, price: target.price });
  }
  return report;
};
