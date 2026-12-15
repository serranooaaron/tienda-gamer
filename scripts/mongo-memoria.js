// Base MongoDB en memoria (mongodb-memory-server) para desarrollo, tests y punta a punta.
// Cada instancia guarda sus datos en una carpeta temporal "mongo-mem-*" de unos 200 MB que se
// borra al cerrarla. Si el proceso se corta antes (Ctrl+C a través de npm, una terminal que se
// cierra, una corrida de tests interrumpida), la carpeta queda en el disco para siempre.
// Por eso, antes de levantar una instancia nueva se borran las que dejaron instancias que ya no corren.
import { readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MongoMemoryServer } from "mongodb-memory-server";

const PREFIX = "mongo-mem-";
// Una carpeta sin PID todavía puede estar arrancando (mongod escribe el lock un instante después).
const MARGEN_MS = 10 * 60 * 1000;

const procesoVivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: existe pero es de otro usuario. Ante la duda, se considera vivo.
    return error.code === "EPERM";
  }
};

// mongod deja su PID en mongod.lock mientras corre y lo vacía al cerrarse bien.
async function enUso(carpeta, ahora) {
  let pid = NaN;
  try {
    pid = Number.parseInt((await readFile(path.join(carpeta, "mongod.lock"), "utf8")).trim(), 10);
  } catch (error) {
    // Bloqueado o ilegible: mejor no tocarla.
    if (error.code !== "ENOENT") return true;
  }
  if (Number.isInteger(pid) && pid > 0) return procesoVivo(pid);
  const { mtimeMs } = await stat(carpeta);
  return ahora - mtimeMs < MARGEN_MS;
}

/**
 * Borra las carpetas de bases en memoria cuyo mongod ya no corre.
 * Nunca toca una instancia viva (de esta app, de otra o de otra corrida de tests en paralelo).
 * @returns {Promise<number>} cuántas carpetas se borraron
 */
export async function limpiarBasesAbandonadas({ dir = os.tmpdir(), ahora = Date.now() } = {}) {
  let entradas;
  try {
    entradas = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let borradas = 0;
  for (const entrada of entradas) {
    if (!entrada.isDirectory() || !entrada.name.startsWith(PREFIX)) continue;
    const carpeta = path.join(dir, entrada.name);
    try {
      if (await enUso(carpeta, ahora)) continue;
      await rm(carpeta, { recursive: true, force: true });
      borradas += 1;
    } catch {
      // En Windows un archivo abierto no se puede borrar: queda para la próxima vez.
    }
  }
  return borradas;
}

/** Limpia lo abandonado y levanta una instancia nueva. */
export async function iniciarMongoEnMemoria(opciones) {
  const borradas = await limpiarBasesAbandonadas();
  const mongod = await MongoMemoryServer.create(opciones);
  return { mongod, borradas };
}
