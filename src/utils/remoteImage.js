// Trae una imagen de otro sitio para guardarla en la tienda ("Traer y guardar" del panel).
//
// Que el servidor pida una dirección que escribió alguien es peligroso: se lo podría usar para
// llegar a direcciones internas (la red de Render, 127.0.0.1, el servicio de metadatos de la
// nube). Por eso:
// - solo https y puerto 443, sin usuario ni contraseña en el link;
// - cada nombre se resuelve y se rechaza si alguna dirección es privada, local o reservada; la
//   conexión usa esa misma resolución (no hay una segunda consulta que se pueda cambiar en el medio);
// - hasta 3 redirecciones, cada una revisada igual;
// - 10 segundos y 15 MB como máximo, y tiene que ser una imagen PNG, JPEG o WebP de verdad.
import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import { imageInfo } from "./imageInfo.js";

export const REMOTE_MAX_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 3;

export class RemoteImageError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Rangos que no son internet pública.
const blocked = new net.BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) blocked.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
]) blocked.addSubnet(address, prefix, "ipv6");

export const isPublicAddress = (address) => {
  const family = net.isIP(address);
  if (!family) return false;
  // IPv4 escrita como IPv6 (::ffff:10.0.0.1): se revisa la IPv4.
  const mapped = family === 6 && /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  return !blocked.check(address, family === 4 ? "ipv4" : "ipv6");
};

// Resolución que solo deja conectar a direcciones públicas. https la usa para abrir el socket.
export const safeLookup = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      return callback(Object.assign(new Error("Dirección no permitida"), { code: "EBLOCKED" }));
    }
    if (options?.all) return callback(null, addresses);
    return callback(null, addresses[0].address, addresses[0].family);
  });
};

export const readImageUrl = (value) => {
  if (typeof value !== "string" || value.length > 2000) throw new RemoteImageError("Pegá el link completo de la imagen (empieza con https://)");
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new RemoteImageError("Ese link no es válido: copiá la dirección completa de la imagen");
  }
  if (url.protocol !== "https:") throw new RemoteImageError("Solo se aceptan links https");
  if (url.username || url.password) throw new RemoteImageError("El link no puede llevar usuario ni contraseña");
  if (url.port && url.port !== "443") throw new RemoteImageError("El link tiene que usar el puerto normal de https");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && !isPublicAddress(host)) throw new RemoteImageError("Ese link apunta a una dirección interna");
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw new RemoteImageError("Ese link apunta a una dirección interna");
  return url;
};

const requestOnce = (url) => new Promise((resolve, reject) => {
  const req = https.get(url, {
    lookup: safeLookup,
    agent: false,
    timeout: TIMEOUT_MS,
    headers: { "User-Agent": "TiendaGamer/1.0 (+imagenes de productos)", Accept: "image/webp,image/jpeg,image/png;q=0.9,*/*;q=0.1" },
  }, (res) => {
    if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
      res.resume();
      return resolve({ redirect: res.headers.location });
    }
    if (res.statusCode !== 200) {
      res.resume();
      return reject(new RemoteImageError(`El sitio respondió ${res.statusCode}: revisá que el link abra la imagen sola`, 422));
    }
    const declared = Number(res.headers["content-length"]);
    if (declared > REMOTE_MAX_BYTES) {
      req.destroy();
      return reject(new RemoteImageError("La imagen de ese link pesa más de 15 MB", 422));
    }
    const chunks = [];
    let total = 0;
    res.on("data", (chunk) => {
      total += chunk.length;
      if (total > REMOTE_MAX_BYTES) {
        req.destroy();
        reject(new RemoteImageError("La imagen de ese link pesa más de 15 MB", 422));
        return;
      }
      chunks.push(chunk);
    });
    res.on("end", () => resolve({ body: Buffer.concat(chunks) }));
    res.on("error", reject);
  });
  req.on("timeout", () => req.destroy(new RemoteImageError("El sitio tardó demasiado en responder", 504)));
  req.on("error", (error) => {
    if (error instanceof RemoteImageError) return reject(error);
    if (error.code === "EBLOCKED") return reject(new RemoteImageError("Ese link apunta a una dirección interna"));
    return reject(new RemoteImageError("No pudimos abrir ese link. Revisá que la imagen sea pública", 422));
  });
});

// Descarga la imagen. Devuelve { buffer, contentType, width, height, url } (url final, tras redirecciones).
// remote.requestOnce se reemplaza en los tests para no salir a internet.
export const remote = { requestOnce };

export const fetchRemoteImage = async (value) => {
  let url = readImageUrl(value);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const result = await remote.requestOnce(url);
    if (result.redirect) {
      if (hop === MAX_REDIRECTS) throw new RemoteImageError("El link redirige demasiadas veces", 422);
      url = readImageUrl(new URL(result.redirect, url).toString());
      continue;
    }
    const info = imageInfo(result.body);
    if (!info) throw new RemoteImageError("Ese link no lleva a una imagen JPG, PNG o WebP (puede ser una página: abrí la imagen sola y copiá ese link)", 422);
    return { buffer: result.body, ...info, url: url.toString() };
  }
  throw new RemoteImageError("El link redirige demasiadas veces", 422);
};
