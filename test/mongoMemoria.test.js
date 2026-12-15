import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect } from "chai";
import { limpiarBasesAbandonadas } from "../scripts/mongo-memoria.js";

// Un PID que seguro ya no corre: el de un proceso que terminó recién.
const pidTerminado = () => spawnSync(process.execPath, ["-e", ""]).pid;
const haceUnaHora = new Date(Date.now() - 60 * 60 * 1000);

describe("Limpieza de bases en memoria abandonadas", () => {
  let dir;

  const carpeta = async (nombre, { lock, vieja = false } = {}) => {
    const ruta = path.join(dir, nombre);
    await mkdir(ruta);
    if (lock !== undefined) await writeFile(path.join(ruta, "mongod.lock"), lock);
    if (vieja) await utimes(ruta, haceUnaHora, haceUnaHora);
  };

  beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "test-limpieza-")); });
  afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

  it("borra la base de un mongod que ya no corre y respeta la de uno vivo", async () => {
    await carpeta("mongo-mem-muerta", { lock: `${pidTerminado()}\n` });
    await carpeta("mongo-mem-viva", { lock: `${process.pid}\n` });

    expect(await limpiarBasesAbandonadas({ dir })).to.equal(1);
    expect(await readdir(dir)).to.deep.equal(["mongo-mem-viva"]);
  });

  it("borra las que quedaron sin PID hace rato, pero no una que recién arranca", async () => {
    await carpeta("mongo-mem-lock-vacio", { lock: "", vieja: true });
    await carpeta("mongo-mem-sin-lock", { vieja: true });
    await carpeta("mongo-mem-arrancando");

    expect(await limpiarBasesAbandonadas({ dir })).to.equal(2);
    expect(await readdir(dir)).to.deep.equal(["mongo-mem-arrancando"]);
  });

  it("no toca carpetas que no son bases en memoria", async () => {
    await carpeta("otra-cosa", { lock: `${pidTerminado()}\n`, vieja: true });

    expect(await limpiarBasesAbandonadas({ dir })).to.equal(0);
    expect(await readdir(dir)).to.deep.equal(["otra-cosa"]);
  });

  it("no falla si la carpeta temporal no existe", async () => {
    expect(await limpiarBasesAbandonadas({ dir: path.join(dir, "no-existe") })).to.equal(0);
  });
});
