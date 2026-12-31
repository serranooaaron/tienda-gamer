// Direcciones guardadas de una cuenta. Viven dentro del usuario: son pocas, siempre se leen
// juntas y no tienen sentido sin él. La primera de la lista es la principal, así nunca hay dos
// ni falta una: elegir otra es pasarla adelante.
import mongoose from "mongoose";
import User from "../models/user.model.js";
import { formatAddress } from "../utils/shipping.js";

export const MAX_ADDRESSES = 5;

export class AddressError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Lo que hace que dos direcciones sean la misma: el lugar, no quién recibe ni cómo se llama.
const PLACE = ["street", "number", "floor", "city", "province", "postalCode"];

const addressId = (value) => {
  if (!mongoose.Types.ObjectId.isValid(value)) throw new AddressError(404, "Esa dirección no existe");
  return new mongoose.Types.ObjectId(String(value));
};

const toView = ({ _id, ...address }, index) => ({
  id: String(_id),
  ...address,
  title: address.label || `${address.street} ${address.number}`,
  line: formatAddress(address),
  principal: index === 0,
});

export const listAddresses = async (userId) => {
  const user = await User.findById(userId).select("addresses").lean();
  return (user?.addresses ?? []).map(toView);
};

const findAddress = async (userId, id) => {
  const found = (await listAddresses(userId)).find((address) => address.id === String(id));
  if (!found) throw new AddressError(404, "Esa dirección no existe");
  return found;
};

// El tope y el repetido van en la misma operación que guarda: dos pedidos a la vez no pasan de
// cinco ni dejan la misma dirección dos veces. Devuelve el id nuevo, o null si no se guardó.
const push = async (userId, address) => {
  const _id = new mongoose.Types.ObjectId();
  const same = Object.fromEntries(PLACE.map((field) => [field, address[field]]));
  const { modifiedCount } = await User.updateOne(
    {
      _id: userId,
      [`addresses.${MAX_ADDRESSES - 1}`]: mongoose.trusted({ $exists: false }),
      addresses: mongoose.trusted({ $not: { $elemMatch: same } }),
    },
    { $push: { addresses: { _id, ...address } } },
  );
  return modifiedCount ? _id : null;
};

export const addAddress = async (userId, address) => {
  const id = await push(userId, address);
  if (id) return findAddress(userId, id);
  const saved = await listAddresses(userId);
  if (saved.some((item) => PLACE.every((field) => item[field] === address[field]))) {
    throw new AddressError(409, "Ya tenés guardada esa dirección");
  }
  throw new AddressError(409, `Podés guardar hasta ${MAX_ADDRESSES} direcciones. Borrá alguna para sumar otra`);
};

// Desde una compra: si ya estaba o no queda lugar, no hay nada que avisar. La compra sigue igual.
export const saveOrderAddress = (userId, { contact, address, notes }) =>
  push(userId, { label: "", ...contact, ...address, notes });

export const updateAddress = async (userId, rawId, address) => {
  const id = addressId(rawId);
  const { matchedCount } = await User.updateOne(
    { _id: userId, "addresses._id": id },
    { $set: { "addresses.$": { _id: id, ...address } } },
  );
  if (!matchedCount) throw new AddressError(404, "Esa dirección no existe");
  return findAddress(userId, id);
};

// Pasa una dirección adelante y deja las demás en su orden, en una sola operación.
export const makePrincipal = async (userId, rawId) => {
  const id = addressId(rawId);
  const only = (operator) => ({ $filter: { input: "$addresses", as: "item", cond: { [operator]: ["$$item._id", id] } } });
  const { matchedCount } = await User.updateOne(
    { _id: userId, "addresses._id": id },
    [{ $set: { addresses: { $concatArrays: [only("$eq"), only("$ne")] } } }],
    { updatePipeline: true },
  );
  if (!matchedCount) throw new AddressError(404, "Esa dirección no existe");
};

export const removeAddress = async (userId, rawId) => {
  const id = addressId(rawId);
  const { matchedCount } = await User.updateOne({ _id: userId, "addresses._id": id }, { $pull: { addresses: { _id: id } } });
  if (!matchedCount) throw new AddressError(404, "Esa dirección no existe");
};
