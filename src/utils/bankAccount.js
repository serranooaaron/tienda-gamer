// Datos de la cuenta para recibir transferencias: validación y formato.
// Los dígitos verificadores atajan el error más común y más caro: un número mal copiado manda
// la plata del comprador a otra cuenta o la deja rebotando.

export class BankInputError extends Error {
  constructor(message, field = null) {
    super(message);
    this.field = field;
  }
}

const digitsOf = (value) => String(value ?? "").replace(/[\s.-]/g, "");

// Dígito verificador de un bloque del CBU: suma ponderada con los pesos 3-1-7-9 que se repiten
// desde la derecha (7-1-3-9 leídos desde la izquierda en el primer bloque).
const cbuCheck = (digits) => {
  const weights = [3, 1, 7, 9];
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    sum += Number(digits[digits.length - 1 - i]) * weights[i % 4];
  }
  return (10 - (sum % 10)) % 10;
};

// CBU (bancos) y CVU (billeteras, empieza con 000): 22 dígitos en dos bloques, cada uno con
// su dígito verificador. Es el mismo cálculo que hace el home banking antes de transferir.
export const isValidCbu = (value) => {
  const cbu = digitsOf(value);
  if (!/^\d{22}$/.test(cbu)) return false;
  const first = cbu.slice(0, 8);
  const second = cbu.slice(8);
  return cbuCheck(first.slice(0, 7)) === Number(first[7]) && cbuCheck(second.slice(0, 13)) === Number(second[13]);
};

// CUIT o CUIL: 11 dígitos, prefijo de persona o empresa y dígito verificador módulo 11.
const CUIT_PREFIXES = ["20", "23", "24", "27", "30", "33", "34"];
export const isValidCuit = (value) => {
  const cuit = digitsOf(value);
  if (!/^\d{11}$/.test(cuit) || !CUIT_PREFIXES.includes(cuit.slice(0, 2))) return false;
  const weights = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = weights.reduce((acc, weight, i) => acc + weight * Number(cuit[i]), 0);
  const rest = 11 - (sum % 11);
  const check = rest === 11 ? 0 : rest === 10 ? 9 : rest;
  return check === Number(cuit[10]);
};

export const formatCuit = (value) => {
  const cuit = digitsOf(value);
  return `${cuit.slice(0, 2)}-${cuit.slice(2, 10)}-${cuit.slice(10)}`;
};

// "…7890": lo que se muestra en avisos y en el registro de cambios.
export const maskCbu = (value) => (value ? `…${digitsOf(value).slice(-4)}` : "sin cargar");

const ALIAS = /^[a-z0-9.-]{6,20}$/;
const TEXT = /^[\p{L}\p{N} .,'&()-]+$/u;
const FIELDS = ["holder", "cbu", "alias", "bankName", "cuit"];

const readText = (value, { field, label, min, max }) => {
  if (typeof value !== "string") throw new BankInputError(`Completá ${label}`, field);
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length < min || text.length > max) throw new BankInputError(`${label[0].toUpperCase()}${label.slice(1)}: entre ${min} y ${max} caracteres`, field);
  if (!TEXT.test(text)) throw new BankInputError(`${label[0].toUpperCase()}${label.slice(1)}: usá letras, números y signos comunes`, field);
  return text;
};

// Valida lo que manda el panel. Solo los campos esperados, cada uno con su tipo y formato.
export const readBankAccount = (body) => {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BankInputError("Faltan los datos de la cuenta");
  const extra = Object.keys(body).filter((key) => !FIELDS.includes(key));
  if (extra.length) throw new BankInputError(`Campos desconocidos: ${extra.join(", ")}`);

  const holder = readText(body.holder, { field: "holder", label: "el titular", min: 3, max: 80 });
  const bankName = readText(body.bankName, { field: "bankName", label: "el banco o billetera", min: 2, max: 60 });
  if (typeof body.cbu !== "string" || !isValidCbu(body.cbu)) {
    throw new BankInputError("El CBU o CVU tiene que tener 22 números y sus dígitos verificadores no coinciden. Copialo de nuevo desde el home banking", "cbu");
  }
  if (typeof body.cuit !== "string" || !isValidCuit(body.cuit)) {
    throw new BankInputError("El CUIT no es válido: son 11 números y el último es un dígito verificador", "cuit");
  }
  let alias = "";
  if (body.alias !== undefined && body.alias !== "") {
    if (typeof body.alias !== "string" || !ALIAS.test(body.alias.trim().toLowerCase())) {
      throw new BankInputError("El alias tiene entre 6 y 20 caracteres: letras, números, puntos y guiones", "alias");
    }
    alias = body.alias.trim().toLowerCase();
  }
  return { holder, bankName, cbu: digitsOf(body.cbu), alias, cuit: digitsOf(body.cuit) };
};
