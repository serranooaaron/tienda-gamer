import { expect } from "chai";
import { buildFaq } from "../src/data/faq.js";
import { ORDER_TTL_MINUTES } from "../src/services/payments.service.js";
import { RESET_MINUTES } from "../src/utils/passwordReset.js";
import { LOGIN_MAX_ATTEMPTS } from "../src/utils/loginLimiter.js";
import { request } from "./helpers.js";

describe("Preguntas frecuentes", () => {
  it("cada pregunta tiene id único, pregunta y respuesta", () => {
    const items = buildFaq().flatMap((section) => section.items);
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).to.equal(ids.length);
    for (const item of items) {
      expect(item.id, item.q).to.match(/^[a-z0-9-]+$/);
      expect(item.q, item.id).to.be.a("string").and.not.empty;
      expect(item.a, item.id).to.be.an("array").and.not.empty;
    }
  });

  it("las cifras salen de las reglas del sistema", () => {
    const text = JSON.stringify(buildFaq());
    expect(text).to.include(`${ORDER_TTL_MINUTES / 60} horas`);
    expect(text).to.include(`vence en ${RESET_MINUTES} minutos`);
    expect(text).to.include(`${LOGIN_MAX_ATTEMPTS} intentos fallidos`);
    // Las reglas de la contraseña se leen como una oración.
    expect(text).to.include("Al menos 10 caracteres, una letra");
  });

  it("la página /ayuda muestra todas las preguntas, con buscador y enlace en el menú y el pie", async () => {
    const page = await request.get("/ayuda").expect(200);
    for (const section of buildFaq()) {
      expect(page.text).to.include(`id="tema-${section.id}"`);
      for (const item of section.items) expect(page.text).to.include(`id="${item.id}"`);
    }
    expect(page.text).to.include("data-faq-search");
    expect(page.text).to.include('src="/js/faq.js"');

    const home = await request.get("/").expect(200);
    expect(home.text.match(/href="\/ayuda"/g)).to.have.length(2);
  });
});
