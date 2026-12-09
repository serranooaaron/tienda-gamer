import { existsSync } from "node:fs";
import { expect } from "chai";
import Product from "../src/models/product.model.js";
import { seedProducts } from "../src/data/seeders.js";
import sampleProducts from "../src/data/products.js";
import { CATEGORIES, CatalogError, GROUPS, checkCategoryFields, cleanSpecs, specSheet } from "../public/js/catalogSchema.js";
import { createProduct, loginAs, productData, request } from "./helpers.js";

describe("Catálogo técnico", () => {
  describe("definición de categorías", () => {
    it("cada categoría tiene subcategorías, marcas y campos sin claves repetidas", () => {
      for (const [key, category] of Object.entries(CATEGORIES)) {
        expect(Object.keys(category.subcategories), key).to.not.be.empty;
        expect(category.brands, key).to.not.be.empty;
        const keys = category.sections.flatMap((section) => section.fields.map((field) => field.key));
        expect(new Set(keys).size, key).to.equal(keys.length);
        for (const field of category.sections.flatMap((section) => section.fields)) {
          expect(["text", "number", "boolean", "select"], `${key}.${field.key}`).to.include(field.type);
          if (field.type === "select") expect(field.options, `${key}.${field.key}`).to.not.be.empty;
        }
      }
    });

    it("cada producto del catálogo inicial tiene su foto en la tienda y un código y título únicos", () => {
      for (const product of sampleProducts) {
        expect(product.thumbnail, product.code).to.match(/^\/image\/[\w./-]+$/);
        expect(existsSync(new URL(`../public${product.thumbnail}`, import.meta.url)), product.thumbnail).to.equal(true);
      }
      expect(new Set(sampleProducts.map((product) => product.code)).size).to.equal(sampleProducts.length);
      expect(new Set(sampleProducts.map((product) => product.title)).size).to.equal(sampleProducts.length);
      // Tres productos o más en cada categoría del catálogo.
      for (const category of Object.keys(CATEGORIES)) {
        expect(sampleProducts.filter((product) => product.category === category).length, category).to.be.at.least(3);
      }
    });

    it("los productos de ejemplo cumplen la ficha de su categoría", () => {
      for (const product of sampleProducts) {
        expect(() => checkCategoryFields(product), product.code).to.not.throw();
        expect(cleanSpecs(product.category, product.specs), product.code).to.deep.equal(product.specs);
      }
    });
  });

  describe("validación de la ficha", () => {
    it("convierte números escritos como texto y omite los campos vacíos", () => {
      expect(cleanSpecs("mouse", { dpi: "26000", weightG: "60,5", sensor: "  PAW3395 ", batteryH: "" }))
        .to.deep.equal({ dpi: 26000, weightG: 60.5, sensor: "PAW3395" });
    });

    it("rechaza campos de otra categoría, tipos incorrectos y opciones que no existen", () => {
      const cases = [
        [{ hotSwap: true }, "no tiene estos campos: hotSwap"],
        [{ dpi: "mucho" }, "DPI máximo: debe ser un número"],
        [{ dpi: -1 }, "debe ser un número"],
        [{ rgb: "si" }, "RGB: debe ser sí o no"],
        [{ grip: "Zurdo" }, "Mano: debe ser una de estas opciones"],
        [{ sensor: "x".repeat(81) }, "hasta 80 caracteres"],
        [["dpi"], "debe ser un objeto"],
      ];
      for (const [specs, message] of cases) {
        expect(() => cleanSpecs("mouse", specs), JSON.stringify(specs)).to.throw(CatalogError, message);
      }
    });

    it("solo acepta subcategorías y marcas de la categoría, sin nombres heredados", () => {
      expect(() => checkCategoryFields({ category: "teclados", subcategory: "mecanicos", brand: "Razer" })).to.not.throw();
      expect(() => checkCategoryFields({ category: "teclados", subcategory: "inalambricos" })).to.throw(CatalogError, "Subcategoría inválida");
      expect(() => checkCategoryFields({ category: "teclados", subcategory: "constructor" })).to.throw(CatalogError);
      expect(() => checkCategoryFields({ category: "teclados", brand: "Logitec" })).to.throw(CatalogError, "Marca inválida");
      expect(() => checkCategoryFields({ category: "teclados", brand: "Intel" })).to.throw(CatalogError);
    });

    it("valida las fichas de componentes y monitores", () => {
      expect(cleanSpecs("placas-de-video", { chip: "GeForce RTX 4060", memoryGb: "8", memoryType: "GDDR6", hdmi: 1, displayPort: 3, backplate: true }))
        .to.deep.equal({ chip: "GeForce RTX 4060", memoryGb: 8, memoryType: "GDDR6", hdmi: 1, displayPort: 3, backplate: true });
      expect(cleanSpecs("procesadores", { series: "Ryzen 7", cores: 8, boostGhz: "5,4" })).to.deep.equal({ series: "Ryzen 7", cores: 8, boostGhz: 5.4 });
      expect(() => cleanSpecs("monitores", { memoryGb: 8 })).to.throw(CatalogError, "no tiene estos campos: memoryGb");
      expect(() => checkCategoryFields({ category: "procesadores", subcategory: "am5", brand: "Logitech" })).to.throw(CatalogError, "Marca inválida");
      expect(() => checkCategoryFields({ category: "motherboards", subcategory: "am5", brand: "Asrock" })).to.not.throw();
    });

    it("procesadores y motherboards se separan por socket: AMD desde AM3 e Intel desde LGA1151", () => {
      const sockets = ["am5", "am4", "am3-plus", "am3", "lga1851", "lga1700", "lga1200", "lga1151"];
      for (const category of ["procesadores", "motherboards"]) {
        expect(Object.keys(CATEGORIES[category].subcategories), category).to.deep.equal(sockets);
        expect(CATEGORIES[category].subcategoryGroups, category).to.deep.equal({ AMD: sockets.slice(0, 4), Intel: sockets.slice(4) });
      }
      expect(() => checkCategoryFields({ category: "procesadores", subcategory: "am3", brand: "AMD" })).to.not.throw();
      expect(() => checkCategoryFields({ category: "motherboards", subcategory: "lga1151", brand: "Asus" })).to.not.throw();
      // Los tipos viejos y los sockets anteriores a la lista no se aceptan.
      expect(() => checkCategoryFields({ category: "procesadores", subcategory: "amd-ryzen" })).to.throw(CatalogError, "Subcategoría inválida");
      expect(() => checkCategoryFields({ category: "procesadores", subcategory: "am2" })).to.throw(CatalogError, "Subcategoría inválida");
      // El socket ya es el tipo: no se repite en la ficha.
      expect(() => cleanSpecs("procesadores", { socket: "AM5" })).to.throw(CatalogError, "no tiene estos campos: socket");
      // AM3 usa DDR3: las memorias y las fichas lo aceptan.
      expect(() => checkCategoryFields({ category: "memorias-ram", subcategory: "ddr3" })).to.not.throw();
      expect(cleanSpecs("procesadores", { memoryType: "DDR3" })).to.deep.equal({ memoryType: "DDR3" });
    });

    it("cada categoría pertenece a un grupo conocido", () => {
      for (const [key, category] of Object.entries(CATEGORIES)) expect(GROUPS, key).to.have.property(category.group);
      expect(Object.keys(CATEGORIES)).to.include.members(["procesadores", "placas-de-video", "memorias-ram", "motherboards", "gabinetes", "almacenamiento", "fuentes", "refrigeracion", "monitores"]);
      for (const key of ["almacenamiento", "fuentes", "refrigeracion"]) expect(CATEGORIES[key].group, key).to.equal("componentes");
      // La barra lateral muestra los componentes primero.
      expect(Object.keys(GROUPS)).to.deep.equal(["componentes", "perifericos", "monitores"]);
    });

    it("valida las fichas de almacenamiento, fuentes y refrigeración", () => {
      expect(cleanSpecs("almacenamiento", { capacity: "1 TB", interface: "PCIe 4.0 NVMe", readMbs: "7000" }))
        .to.deep.equal({ capacity: "1 TB", interface: "PCIe 4.0 NVMe", readMbs: 7000 });
      expect(cleanSpecs("fuentes", { powerRange: "700 a 850 W", powerW: 750, certification: "80 Plus Gold", atx3: true }))
        .to.deep.equal({ powerRange: "700 a 850 W", powerW: 750, certification: "80 Plus Gold", atx3: true });
      expect(() => cleanSpecs("refrigeracion", { radiator: "100 mm" })).to.throw(CatalogError, "Radiador: debe ser una de estas opciones");
      expect(() => checkCategoryFields({ category: "fuentes", subcategory: "modulares", brand: "Seasonic" })).to.not.throw();
    });

    it("muestra la ficha de un monitor con sus unidades", () => {
      const sheet = specSheet("monitores", { sizeIn: 27, refreshHz: 165, brightnessNits: 350, pivot: true });
      expect(sheet[0].rows).to.deep.include({ label: "Tamaño", value: "27 pulgadas" });
      expect(sheet[1].rows).to.deep.include({ label: "Brillo", value: "350 cd/m²" });
      expect(sheet.find((section) => section.title === "Ergonomía").rows).to.deep.equal([{ label: "Pivote (vertical)", value: "Sí" }]);
    });

    it("arma la ficha para mostrar con unidades, formato local y sin secciones vacías", () => {
      const sheet = specSheet("mouse", { dpi: 26000, weightG: 60, rgb: false });
      expect(sheet.map((section) => section.title)).to.deep.equal(["Sensor", "Diseño"]);
      expect(sheet[0].rows).to.deep.equal([{ label: "DPI máximo", value: "26.000" }]);
      expect(sheet[1].rows).to.deep.include({ label: "Peso", value: "60 g" });
      expect(sheet[1].rows).to.deep.include({ label: "RGB", value: "No" });
    });
  });

  describe("API de productos con marca y ficha", () => {
    const keyboard = () => ({
      ...productData({ category: "teclados" }),
      subcategory: "mecanicos",
      brand: "Redragon",
      model: "K552 Kumara",
      warrantyMonths: 12,
      specs: { layout: "TKL (80 %)", switchType: "Táctil", hotSwap: false, weightG: "900" },
    });

    it("un administrador crea un producto con marca, subcategoría y ficha validadas", async () => {
      const { agent } = await loginAs("admin");
      const res = await agent.post("/api/products").send(keyboard()).expect(201);

      expect(res.body.payload).to.include({ brand: "Redragon", subcategory: "mecanicos", model: "K552 Kumara", warrantyMonths: 12 });
      expect(res.body.payload.specs).to.deep.equal({ layout: "TKL (80 %)", switchType: "Táctil", hotSwap: false, weightG: 900 });
    });

    it("rechaza marcas, subcategorías o campos de la ficha que no corresponden y dice por qué", async () => {
      const { agent } = await loginAs("admin");
      const cases = [
        [{ brand: "Intel" }, "Marca inválida para Teclados"],
        [{ subcategory: "inalambricos" }, "Subcategoría inválida para Teclados"],
        [{ specs: { dpi: 16000 } }, "no tiene estos campos: dpi"],
        [{ warrantyMonths: 500 }, "La garantía va de 0 a 120 meses"],
      ];
      for (const [override, message] of cases) {
        const res = await agent.post("/api/products").send({ ...keyboard(), ...override });
        expect(res.status, message).to.equal(400);
        expect(res.body.message).to.include(message);
      }
    });

    it("acepta lo que envía el formulario del panel: números como texto con coma, sí/no y campos vacíos", async () => {
      const { agent } = await loginAs("admin");
      const res = await agent
        .post("/api/products")
        .send({
          ...productData({ category: "mouse" }),
          subcategory: null,
          brand: "Logitech",
          model: "",
          warrantyMonths: "",
          specs: { dpi: "25600", weightG: "60,5", rgb: false, grip: "Diestro" },
        })
        .expect(201);

      expect(res.body.payload).to.include({ brand: "Logitech", subcategory: null, warrantyMonths: null });
      expect(res.body.payload.specs).to.deep.equal({ dpi: 25600, weightG: 60.5, rgb: false, grip: "Diestro" });
    });

    it("al editar valida contra la categoría guardada y no deja cambiarla si la ficha anterior no encaja", async () => {
      const { agent } = await loginAs("admin");
      const created = (await agent.post("/api/products").send(keyboard()).expect(201)).body.payload;

      await agent.put(`/api/products/${created._id}`).send({ specs: { layout: "60 %" } }).expect(200);
      const badSpecs = await agent.put(`/api/products/${created._id}`).send({ specs: { dpi: 800 } });
      const badMove = await agent.put(`/api/products/${created._id}`).send({ category: "mouse" });
      const goodMove = await agent
        .put(`/api/products/${created._id}`)
        .send({ category: "mouse", subcategory: "inalambricos", brand: "Razer", specs: { dpi: 30000 } });

      expect(badSpecs.status).to.equal(400);
      expect(badMove.status).to.equal(400);
      expect(goodMove.status).to.equal(200);
      expect(goodMove.body.payload.specs).to.deep.equal({ dpi: 30000 });
    });
  });

  describe("página del producto", () => {
    it("muestra marca, modelo, garantía y la ficha técnica en secciones", async () => {
      const product = await createProduct({
        title: "Mouse inalámbrico de prueba",
        brand: "Logitech",
        subcategory: "inalambricos",
        model: "G Pro X Superlight",
        warrantyMonths: 24,
        specs: { sensor: "HERO 25K", dpi: 25600, weightG: 63, connection: "Inalámbrico 2,4 GHz", batteryH: 70 },
      });

      const page = await request.get(`/products/${product._id}`).expect(200);

      expect(page.text).to.include("Logitech · Mouse");
      expect(page.text).to.include("Modelo G Pro X Superlight");
      expect(page.text).to.include("Garantía de 24 meses");
      expect(page.text).to.include(">Inalámbricos</span>");
      expect(page.text).to.include('id="specs-title">Especificaciones');
      for (const text of [">Sensor</h3>", "<dt>DPI máximo</dt><dd>25.600</dd>", "<dt>Peso</dt><dd>63 g</dd>", "<dt>Batería</dt><dd>70 h</dd>"]) {
        expect(page.text).to.include(text);
      }
    });

    it("un producto cargado antes de las fichas se sigue viendo, sin la sección", async () => {
      const { insertedId } = await Product.collection.insertOne({ ...productData({ title: "Producto viejo sin ficha" }), status: true });
      const page = await request.get(`/products/${insertedId}`).expect(200);
      expect(page.text).to.include("Producto viejo sin ficha");
      expect(page.text).to.not.include("Especificaciones");
    });

    it("escapa los datos de la ficha", async () => {
      const product = await createProduct({ specs: { sensor: "<img src=x onerror=alert(1)>" } });
      const page = await request.get(`/products/${product._id}`).expect(200);
      expect(page.text).to.not.include("<img src=x");
      expect(page.text).to.include("&lt;img src&#x3D;x");
    });
  });

  describe("categorías vacías", () => {
    it("el inicio solo muestra banners con productos; la barra lateral, todas las categorías", async () => {
      await createProduct({ category: "teclados", subcategory: "mecanicos" });

      // Los banners del inicio llevan al catálogo con su filtro (Handlebars escapa "=" y "&").
      const home = await request.get("/").expect(200);
      const banners = home.text.match(/<ul class="categories__track"[\s\S]*?<\/ul>/)[0];
      expect(banners).to.include('href="/products?category&#x3D;teclados&amp;sub&#x3D;mecanicos"').and.include("Teclados mecánicos");
      expect(banners).to.not.include("Monitores gamer");

      // Handlebars escapa el "=" de los links: las categorías se buscan por su nombre.
      const side = (text) => text.match(/<nav class="side-nav"[\s\S]*?<\/nav>/)[0];
      const list = side((await request.get("/products").expect(200)).text);
      for (const definition of Object.values(CATEGORIES)) expect(list).to.include(`<span class="side-cat__name">${definition.label}</span>`);
      // Agrupadas, con los componentes primero.
      const groups = [...list.matchAll(/<p class="side-nav__group">([^<]+)<\/p>/g)].map((match) => match[1]);
      expect(groups).to.deep.equal(["Componentes", "Periféricos", "Monitores"]);
      // Solo nombres: sin los íconos de las categorías.
      expect(list).to.not.match(/[\u{1F300}-\u{1FAFF}\u2328\u2744]/u);
      // Una categoría sin productos no muestra conteo; la que tiene, sí.
      expect(list).to.match(/<span class="side-cat__name">Fuentes<\/span>\s*<\/summary>/);
      expect(list).to.match(/<span class="side-cat__name">Teclados<\/span>\s*<small>1<\/small>/);

      // Una categoría vacía se puede abrir y avisa que todavía no tiene productos.
      const empty = await request.get("/products?category=fuentes").expect(200);
      expect(side(empty.text)).to.match(/<details class="side-cat" open>[\s\S]*?Fuentes/);
      expect(empty.text).to.include("Todavía no hay productos en Fuentes");
      // Con productos, una búsqueda sin resultados sigue diciendo que no hubo coincidencias.
      const none = await request.get("/products?category=teclados&q=zzz").expect(200);
      expect(none.text).to.include("No encontramos productos").and.not.include("Todavía no hay productos");
    });

    it("la barra muestra todos los tipos y separa los procesadores en AMD e Intel con sus sockets", async () => {
      await createProduct({ title: "Ryzen 5 5600", category: "procesadores", subcategory: "am4", brand: "AMD" });
      const page = await request.get("/products?category=procesadores").expect(200);
      const open = page.text.match(/<details class="side-cat" open>[\s\S]*?<\/details>/)[0];
      const plain = open.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      // Grupo AMD con sus sockets, del más nuevo al más viejo, y después Intel. Dentro del grupo, sin repetir la marca.
      expect(plain).to.include("AMD AM5 AM4 1 AM3+ AM3 Intel LGA1851 LGA1700 LGA1200 LGA1151");
      expect(open).to.include("sub&#x3D;am3-plus");
      // Los tipos sin productos también están en otras categorías.
      const storage = (await request.get("/products?category=almacenamiento").expect(200)).text;
      expect(storage).to.include(">SSD M.2</a>").and.include(">SSD SATA</a>").and.include(">Discos rígidos</a>");
    });
  });

  describe("seed", () => {
    it("completa marca y ficha de los productos existentes sin pisar precio ni stock", async () => {
      const [first] = sampleProducts;
      await Product.collection.insertOne({ ...first, brand: undefined, specs: undefined, subcategory: undefined, price: 999, stock: 1 });

      await seedProducts();
      const stored = await Product.findOne({ code: first.code }).lean();

      expect(stored).to.include({ price: 999, stock: 1, brand: first.brand, subcategory: first.subcategory });
      expect(stored.specs).to.deep.equal(first.specs);
      expect(await Product.countDocuments()).to.equal(sampleProducts.length);
    });
  });
});
