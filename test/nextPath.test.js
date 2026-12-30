import { expect } from "chai";
import { loginAs, request as http } from "./helpers.js";

const HOME = "/products";
const INTERNAL = ["/cart", "/products?category=mouse&sort=asc", "/products?q=teclado%20mec%C3%A1nico", "/orders?volver=https://example.com"];

// Formas de llegar a otro sitio con un texto que empieza con "/". El navegador toma "\" como "/"
// y saltea tabulaciones y saltos de línea, así que todas terminan siendo "//example.com".
const EXTERNAL = {
  "dirección completa": "https://example.com",
  "sin protocolo": "//example.com",
  "tres barras": "///example.com",
  "barra invertida": "/\\example.com",
  "dos barras invertidas": "\\\\example.com",
  "barra invertida y barra": "/\\/example.com",
  "tabulación en el medio": "/\t/example.com",
  "salto de línea en el medio": "/\n/example.com",
  "retorno de carro en el medio": "/\r\\example.com",
  "espacio adelante": " //example.com",
  "código": "javascript:alert(1)",
  "usuario y contraseña": "//tienda@example.com/",
};
const SITE = "https://sitio.example";
const decode = (text) => text.replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
  .replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
// A dónde iría el navegador después de ingresar.
const destination = (html) => decode(html.match(/data-next="([^"]*)"/)[1]);

const asUser = async (use) => use((await loginAs()).agent);

describe("Destino después de ingresar", () => {
  for (const [name, next] of Object.entries(EXTERNAL)) {
    it(`no lleva a otro sitio: ${name}`, async () => {
      for (const path of ["/login", "/register"]) {
        const page = await http.get(path).query({ next }).expect(200);
        expect(destination(page.text), path).to.equal(HOME);
      }
      // Con la sesión iniciada redirige el servidor.
      const redirect = await asUser((agent) => agent.get("/login").query({ next }).expect(302));
      expect(redirect.headers.location).to.equal(HOME);
    });
  }

  it("vuelve a la página interna, con sus filtros y sus tildes", async () => {
    for (const next of INTERNAL) {
      const page = await http.get("/login").query({ next }).expect(200);
      expect(destination(page.text)).to.equal(next);
      expect(new URL(next, SITE).origin).to.equal(SITE);
    }
    const redirect = await asUser((agent) => agent.get("/login").query({ next: INTERNAL[0] }).expect(302));
    expect(redirect.headers.location).to.equal(INTERNAL[0]);
  });

  it("una ruta que recién al normalizarse empieza con dos barras se queda en el sitio", async () => {
    const page = await http.get("/login").query({ next: "/.//example.com" }).expect(200);
    expect(new URL(destination(page.text), SITE).origin).to.equal(SITE);
  });

  it("sin destino, repetido o con otro tipo de dato, va a la página de siempre", async () => {
    for (const query of ["", "?next=", "?next=/a&next=//example.com", "?next[a]=/x", `?next=/${"%5C".repeat(3000)}`]) {
      const page = await http.get(`/login${query}`).expect(200);
      expect(destination(page.text), query.slice(0, 30)).to.equal(HOME);
    }
  });
});
