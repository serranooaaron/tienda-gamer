import { expect } from "chai";
import Order from "../src/models/order.model.js";
import Product from "../src/models/product.model.js";
import ProductImage from "../src/models/productImage.model.js";
import { imageInfo } from "../src/utils/imageInfo.js";
import { RemoteImageError, fetchRemoteImage, isPublicAddress, readImageUrl, remote, safeLookup } from "../src/utils/remoteImage.js";
import { createProduct, loginAs, request } from "./helpers.js";

// Encabezados reales de cada formato con las medidas pedidas, y relleno: alcanza para validar.
const png = (width, height, fill = "a") => {
  const header = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.from(`relleno-${fill}`.padEnd(64, "x"))]);
};
const jpg = (width, height) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff]), Buffer.alloc(64),
]);
const webp = (width, height) => {
  const b = Buffer.alloc(30 + 64);
  b.write("RIFF", 0, "ascii");
  b.write("WEBP", 8, "ascii");
  b.write("VP8X", 12, "ascii");
  b.writeUIntLE(width - 1, 24, 3);
  b.writeUIntLE(height - 1, 27, 3);
  return b;
};

const upload = (agent, buffer, { filename = "foto.webp", contentType = "image/webp", sourceUrl } = {}) => {
  let req = agent.post("/api/products/images").attach("image", buffer, { filename, contentType });
  if (sourceUrl) req = req.field("sourceUrl", sourceUrl);
  return req;
};
const binary = (res, cb) => {
  const chunks = [];
  res.on("data", (chunk) => chunks.push(chunk));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe("Fotos de productos guardadas en la base", () => {
  describe("lectura del formato y las medidas", () => {
    it("reconoce PNG, JPG y WebP por sus bytes y lee las medidas", () => {
      expect(imageInfo(png(800, 600))).to.deep.equal({ contentType: "image/png", width: 800, height: 600 });
      expect(imageInfo(jpg(1200, 900))).to.deep.equal({ contentType: "image/jpeg", width: 1200, height: 900 });
      expect(imageInfo(webp(1000, 1000))).to.deep.equal({ contentType: "image/webp", width: 1000, height: 1000 });
      expect(imageInfo(Buffer.from("<svg onload=alert(1)>"))).to.equal(null);
      expect(imageInfo(Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(40)]))).to.equal(null);
    });
  });

  describe("subir", () => {
    it("el administrador sube una foto, queda en la base y se sirve con caché larga", async () => {
      const { agent, email } = await loginAs("admin");
      const res = await upload(agent, webp(1200, 900)).expect(201);
      expect(res.body.payload).to.include({ width: 1200, height: 900, created: true });
      expect(res.body.payload.url).to.match(/^\/image\/subidas\/[a-f0-9]{24}\.webp$/);

      const saved = await ProductImage.findOne().lean();
      expect(saved).to.include({ contentType: "image/webp", width: 1200, height: 900, uploadedByEmail: email });
      expect(saved.source.kind).to.equal("archivo");

      const image = await request.get(res.body.payload.url).buffer(true).parse(binary).expect(200);
      expect(image.headers["content-type"]).to.equal("image/webp");
      expect(image.headers["cache-control"]).to.equal("public, max-age=31536000, immutable");
      expect(image.headers["content-security-policy"]).to.include("sandbox");
      expect(image.body.equals(webp(1200, 900))).to.equal(true);
      // Con el ETag, el navegador revalida sin volver a bajarla.
      await request.get(res.body.payload.url).set("If-None-Match", image.headers.etag).expect(304);
    });

    it("JPG y PNG también se aceptan, y la misma foto dos veces se guarda una sola vez", async () => {
      const { agent } = await loginAs("admin");
      const jpgRes = await upload(agent, jpg(900, 700), { filename: "a.jpg", contentType: "image/jpeg" }).expect(201);
      expect(jpgRes.body.payload.url).to.match(/\.jpg$/);
      await upload(agent, png(600, 600), { filename: "a.png", contentType: "image/png" }).expect(201);
      const again = await upload(agent, png(600, 600), { filename: "otra.png", contentType: "image/png" }).expect(200);
      expect(again.body.payload.created).to.equal(false);
      expect(await ProductImage.countDocuments()).to.equal(2);
    });

    it("dos subidas iguales a la vez guardan una sola", async () => {
      const { agent } = await loginAs("admin");
      const results = await Promise.all([1, 2, 3].map(() => upload(agent, webp(900, 900))));
      expect(results.every((res) => [200, 201].includes(res.status))).to.equal(true);
      expect(new Set(results.map((res) => res.body.payload.url)).size).to.equal(1);
      expect(await ProductImage.countDocuments()).to.equal(1);
    });

    it("anota el link de origen cuando la foto vino de otro sitio", async () => {
      const { agent } = await loginAs("admin");
      await upload(agent, webp(800, 800), { sourceUrl: "https://fabricante.example/fotos/mouse.jpg" }).expect(201);
      const saved = await ProductImage.findOne().lean();
      expect(saved.source).to.deep.equal({ kind: "link", url: "https://fabricante.example/fotos/mouse.jpg" });
      await upload(agent, webp(801, 800), { sourceUrl: "http://127.0.0.1/x.png" }).expect(400);
    });

    it("pide el formato: rechaza fotos chicas, sin achicar, falsas, de otro tipo o pesadas, sin guardar nada", async () => {
      const { agent } = await loginAs("admin");
      const small = await upload(agent, webp(1200, 300)).expect(400);
      expect(small.body.message).to.include("1200 × 300").and.include("400 px");
      const huge = await upload(agent, webp(4000, 3000)).expect(400);
      expect(huge.body.message).to.include("achicada");
      const fake = await upload(agent, Buffer.from("<script>alert(1)</script>".padEnd(64))).expect(400);
      expect(fake.body.message).to.include("no es una imagen");
      const svg = await upload(agent, Buffer.from("<svg onload=alert(1)>"), { filename: "logo.svg", contentType: "image/svg+xml" }).expect(400);
      expect(svg.body.message).to.include("JPG, PNG o WebP");
      const heavy = await upload(agent, Buffer.concat([webp(800, 800), Buffer.alloc(1024 * 1024)])).expect(400);
      expect(heavy.body.message).to.include("1 MB");
      await agent.post("/api/products/images").field("nada", "x").expect(400);
      expect(await ProductImage.countDocuments()).to.equal(0);
    });

    it("solo el administrador sube, trae o borra imágenes", async () => {
      for (const role of ["user"]) {
        const { agent } = await loginAs(role);
        await upload(agent, webp(800, 800)).expect(403);
        await agent.post("/api/products/images/fetch").send({ url: "https://example.com/a.png" }).expect(403);
        await agent.delete("/api/products/images/64b000000000000000000000").expect(403);
      }
      await request.post("/api/products/images").attach("image", webp(800, 800), { filename: "a.webp", contentType: "image/webp" }).expect(401);
      expect(await ProductImage.countDocuments()).to.equal(0);
    });

    it("un producto se guarda con la foto subida y la tienda la muestra", async () => {
      const { agent } = await loginAs("admin");
      const { body } = await upload(agent, webp(800, 800)).expect(201);
      const product = await createProduct();
      await agent.put(`/api/products/${product._id}`).send({ thumbnail: body.payload.url }).expect(200);
      const page = await request.get(`/products/${product._id}`).expect(200);
      expect(page.text).to.include(body.payload.url);
    });

    it("una dirección inventada o con otra extensión no sirve nada", async () => {
      const { agent } = await loginAs("admin");
      const { body } = await upload(agent, webp(800, 800)).expect(201);
      await request.get(body.payload.url.replace(".webp", ".png")).expect(404);
      await request.get("/image/subidas/64b000000000000000000000.webp").expect(404);
      await request.get("/image/subidas/..%2F..%2Findex.js").expect(404);
    });
  });

  describe("panel", () => {
    it("el selector ofrece las subidas, las de fábrica y pide el formato", async () => {
      const { agent } = await loginAs("admin");
      const { body } = await upload(agent, webp(800, 600)).expect(201);
      const page = await agent.get("/admin").expect(200);
      expect(page.text).to.include('<optgroup label="Subidas desde el panel">').and.include(`value="${body.payload.url}"`);
      expect(page.text).to.include("800 × 600");
      expect(page.text).to.include('<optgroup label="De fábrica">').and.include('value="/image/productos/');
      expect(page.text).to.include("Formato pedido:").and.include("Traer y guardar").and.include("Usar el link sin copiar");
    });
  });

  describe("borrar", () => {
    it("borra una foto sin uso, y protege las que usa un producto o una compra", async () => {
      const { agent } = await loginAs("admin");
      const free = (await upload(agent, webp(800, 800)).expect(201)).body.payload.url;
      const inProduct = (await upload(agent, webp(801, 800)).expect(201)).body.payload.url;
      const inOrder = (await upload(agent, webp(802, 800)).expect(201)).body.payload.url;
      const idOf = (url) => url.split("/").pop().split(".")[0];

      const product = await createProduct({ thumbnail: inProduct });
      await Order.create({ code: "TG-IMG00001", user: product._id, items: [{ product: product._id, title: "X", thumbnail: inOrder, price: 1, quantity: 1 }], total: 1 });

      const used = await agent.delete(`/api/products/images/${idOf(inProduct)}`).expect(409);
      expect(used.body.message).to.include(product.title);
      await agent.delete(`/api/products/images/${idOf(inOrder)}`).expect(409);
      await agent.delete(`/api/products/images/${idOf(free)}`).expect(200);
      await request.get(free).expect(404);
      await agent.delete("/api/products/images/no-es-un-id").expect(404);
      expect(await ProductImage.countDocuments()).to.equal(2);
    });
  });

  describe("traer de un link", () => {
    const originalRequest = remote.requestOnce;
    afterEach(() => { remote.requestOnce = originalRequest; });

    it("trae la imagen y se la devuelve al panel para achicarla, siguiendo redirecciones", async () => {
      const { agent } = await loginAs("admin");
      const seen = [];
      remote.requestOnce = async (url) => {
        seen.push(url.toString());
        if (url.pathname === "/corta") return { redirect: "/fotos/mouse.jpg" };
        return { body: jpg(1600, 1200) };
      };
      const res = await agent.post("/api/products/images/fetch").send({ url: "https://tienda-del-fabricante.example/corta" })
        .buffer(true).parse(binary).expect(200);
      expect(res.headers["content-type"]).to.equal("image/jpeg");
      expect(res.headers["cache-control"]).to.equal("no-store");
      expect(res.body.equals(jpg(1600, 1200))).to.equal(true);
      expect(seen).to.deep.equal(["https://tienda-del-fabricante.example/corta", "https://tienda-del-fabricante.example/fotos/mouse.jpg"]);
      // Traerla no guarda nada: se guarda cuando el panel sube la versión achicada.
      expect(await ProductImage.countDocuments()).to.equal(0);
    });

    it("rechaza páginas, fotos chicas, redirecciones a direcciones internas, bucles y links inválidos", async () => {
      const { agent } = await loginAs("admin");
      remote.requestOnce = async () => ({ body: Buffer.from("<html>una página</html>") });
      expect((await agent.post("/api/products/images/fetch").send({ url: "https://sitio.example/pagina" }).expect(422)).body.message).to.include("página");

      remote.requestOnce = async () => ({ body: png(300, 300) });
      expect((await agent.post("/api/products/images/fetch").send({ url: "https://sitio.example/chica.png" }).expect(422)).body.message).to.include("400 px");

      remote.requestOnce = async () => ({ redirect: "https://169.254.169.254/latest/meta-data" });
      expect((await agent.post("/api/products/images/fetch").send({ url: "https://sitio.example/trampa" }).expect(400)).body.message).to.include("interna");

      let hops = 0;
      remote.requestOnce = async () => { hops += 1; return { redirect: `/vuelta-${hops}` }; };
      await agent.post("/api/products/images/fetch").send({ url: "https://sitio.example/loop" }).expect(422);
      expect(hops).to.equal(4);

      remote.requestOnce = async () => { throw new Error("no debería pedir nada"); };
      for (const url of ["http://sitio.example/a.png", "https://127.0.0.1/a.png", "https://[::1]/a.png", "https://localhost/a.png", "https://user:clave@sitio.example/a.png", "https://sitio.example:8443/a.png", "no es un link", { $ne: "" }, "x".repeat(3000)]) {
        await agent.post("/api/products/images/fetch").send({ url }).expect(400);
      }
    });

    it("solo deja conectar a direcciones públicas", async () => {
      for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
        expect(isPublicAddress(ip), ip).to.equal(false);
      }
      for (const ip of ["8.8.8.8", "200.45.1.1", "2800:3f0:4002:80b::200e"]) expect(isPublicAddress(ip), ip).to.equal(true);
      expect(() => readImageUrl("https://10.0.0.5/foto.png")).to.throw(RemoteImageError);
      // Un nombre que resuelve a una dirección local no llega a conectarse.
      const error = await new Promise((resolve) => safeLookup("localhost", {}, (err) => resolve(err)));
      expect(error?.code).to.equal("EBLOCKED");
      let caught = null;
      await fetchRemoteImage("https://localhost/x.png").catch((err) => { caught = err; });
      expect(caught).to.be.instanceOf(RemoteImageError);
    });
  });

  it("las fotos de fábrica siguen saliendo de la carpeta del repo", async () => {
    const res = await request.get("/image/productos/ms-logitech-g203.webp").expect(200);
    expect(res.headers["content-type"]).to.equal("image/webp");
  });
});
