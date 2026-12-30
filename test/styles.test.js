import { readdirSync, readFileSync } from "node:fs";
import { expect } from "chai";

const folder = new URL("../public/css/", import.meta.url);

// Un bloque sin cerrar no da error: el navegador mete adentro todo lo que sigue. Si es una media
// query de celular, el resto de la hoja deja de aplicarse en pantallas grandes.
describe("Hojas de estilo", () => {
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".css"))) {
    it(`${file} cierra todos sus bloques`, () => {
      const css = readFileSync(new URL(file, folder), "utf8").replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ""));
      const open = [];
      css.split("\n").forEach((line, index) => {
        for (const char of line) {
          if (char === "{") open.push(`línea ${index + 1}: ${line.trim()}`);
          if (char === "}") expect(open.pop(), `llave de más en la línea ${index + 1}`).to.be.a("string");
        }
      });
      expect(open).to.deep.equal([]);
    });
  }
});
