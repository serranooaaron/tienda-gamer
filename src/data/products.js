// Catalogo inicial de la tienda: lo usan el seed (Atlas) y el modo de desarrollo en memoria.
// Los periféricos de la tienda y, aparte, el catálogo de hardware (src/data/hardware.js).
import hardware from "./hardware.js";

const products = [
  {
    title: "Micrófono Redragon Quasar GM200",
    description:
      "El Quasar constituye el salto de calidad sonoro que necesitás para afrontar el streaming con profesionalismo. Un micrófono de condensador que captura la voz con nitidez excelente sin requerir de tu parte conocimientos técnicos sofisticados en ingeniería de sonido. Simple, práctico, efectivo.",
    code: "QUASAR-GM200",
    stock: 5,
    thumbnail: "/image/QUAZAR-1.png",
    price: 59990,
    status: true,
    category: "microfonos",
    brand: "Redragon",
    subcategory: "usb",
    model: "GM200 Quasar",
    warrantyMonths: 12,
    specs: { capsule: "Condensador", polarPattern: "Cardioide", connection: "USB-A", stand: true }
  },
  {
    title: "Webcam Redragon Hitman GW800",
    description:
      "Transmití, enseñá, entretené; mostrate haciendo lo que mejor hacés. La Hitman es la herramienta perfecta para ello: una webcam diseñada específicamente para streaming, que se adapta a las necesidades precisas de los nuevos y futuros creadores de contenido del gaming y la tecnología.",
    code: "HITMAN-GW800",
    stock: 2,
    thumbnail: "/image/HITMAN-800.png",
    price: 69990,
    status: true,
    category: "webcams",
    brand: "Redragon",
    subcategory: "full-hd",
    model: "GW800 Hitman",
    warrantyMonths: 12,
    specs: { resolution: "1080p", fps: 30, microphone: "Mono", autofocus: false }
  },
  {
    title: "Mouse Redragon K1NG M724",
    description:
      "El K1NG es un ratón ultraliviano y competitivo que deja de lado los adornos para concentrarse en el rendimiento.",
    code: "KING-M724",
    stock: 6,
    thumbnail: "/image/KING-M724-B.png",
    price: 28990,
    status: true,
    category: "mouse",
    brand: "Redragon",
    subcategory: "con-cable",
    model: "M724 K1NG",
    warrantyMonths: 12,
    specs: { buttons: 6, grip: "Diestro", rgb: true, connection: "Cable USB" }
  },
  {
    title: "Mouse Redragon Centrophorus M601 RGB",
    description:
      "Por su muy buen diseño, por su excelente rendimiento, por su prolongada vida útil, el Centrophorus es y seguirá siendo uno de los grandes preferidos del público. Sencillamente, sabés que podés confiar en él.",
    code: "M601-RGB",
    stock: 16,
    thumbnail: "/image/CETROPHORUS-RGB.png",
    price: 22990,
    status: true,
    category: "mouse",
    brand: "Redragon",
    subcategory: "con-cable",
    model: "M601 Centrophorus",
    warrantyMonths: 12,
    specs: { dpi: 7200, buttons: 6, grip: "Diestro", rgb: true, connection: "Cable USB" }
  },
  {
    title: "Auriculares Redragon Lamia 2 H320",
    description:
      "Todos los componentes de los Lamia2 están diseñados para durar. La diadema metálica y el brazo flexible del micrófono admiten una enorme amplitud de tensión, el cable resiste miles de flexiones, y la firme armazón de las copas, a prueba de golpes, protege fiablemente los componentes internos. Son muy sólidos.",
    code: "LAMIA2-H320",
    stock: 7,
    thumbnail: "/image/LAMIA.png",
    price: 67990,
    status: true,
    category: "auriculares",
    brand: "Redragon",
    subcategory: "con-cable",
    model: "H320 Lamia 2",
    warrantyMonths: 12,
    specs: { sound: "Surround 7.1 virtual", microphone: "Fijo", connection: "USB", rgb: true }
  },
  {
    title: "Auriculares Redragon Ares H120",
    description:
      "Con su bajo peso y sus generosas almohadillas en las copas y en la vincha, los Ares realmente minimizan el estrés del contacto y resultan muy cómodos, incluso en el uso prolongado.",
    code: "ARES-H120",
    stock: 8,
    thumbnail: "/image/ARES.png",
    price: 26990,
    status: true,
    category: "auriculares",
    brand: "Redragon",
    subcategory: "con-cable",
    model: "H120 Ares",
    warrantyMonths: 12,
    specs: { sound: "Estéreo", microphone: "Fijo", connection: "Jack 3,5 mm" }
  },
  {
    title: "Micrófono Redragon Blazar GM300",
    description:
      "Micrófono de condensador con soporte antivibración y trípode incluido. Captura tu voz con claridad para streaming, podcasts y partidas en equipo.",
    code: "BLAZAR-GM300",
    stock: 4,
    thumbnail: "/image/BLAZAR.png",
    price: 99990,
    status: true,
    category: "microfonos",
    brand: "Redragon",
    subcategory: "usb",
    model: "GM300 Blazar",
    warrantyMonths: 12,
    specs: { capsule: "Condensador", polarPattern: "Cardioide", connection: "USB-A" }
  },
  {
    title: "Auriculares Redragon Cybill H312",
    description:
      "Auriculares over-ear con almohadillas acolchadas y micrófono desmontable. Sonido envolvente para escuchar cada paso en tus partidas.",
    code: "CYBILL-H312",
    stock: 7,
    thumbnail: "/image/Cybill.png",
    price: 86990,
    status: true,
    category: "auriculares",
    brand: "Redragon",
    subcategory: "con-cable",
    model: "H312 Cybill",
    warrantyMonths: 12,
    specs: { sound: "Surround 7.1 virtual", microphone: "Desmontable", connection: "USB", rgb: true }
  },
  {
    title: "Mouse Redragon King Pro M916",
    description:
      "Mouse inalámbrico ultraliviano con sensor de alta precisión y batería de larga duración, pensado para juego competitivo.",
    code: "KING-PRO-M916",
    stock: 0,
    thumbnail: "/image/KING-PRO-1K-BLACK-M916.png",
    price: 69990,
    status: true,
    category: "mouse",
    brand: "Redragon",
    subcategory: "inalambricos",
    model: "M916 King Pro",
    warrantyMonths: 12,
    specs: { grip: "Diestro", connection: "Multimodo (2,4 GHz + Bluetooth)", rgb: true }
  }
];

export default [...products, ...hardware];
