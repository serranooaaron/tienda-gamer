import express from "express";
import { requireAuth } from "../middlewares/auth.middleware.js";
import { AddressError, addAddress, listAddresses, makePrincipal, removeAddress, updateAddress } from "../services/addresses.service.js";
import { ShippingInputError, readSavedAddress } from "../utils/shipping.js";
import { serverError } from "../utils/errorResponses.js";

// Direcciones guardadas de quien tiene la sesión iniciada. El dueño sale siempre de la sesión:
// el id de una dirección ajena responde igual que uno que no existe.
const addressesRouter = express.Router();
addressesRouter.use(requireAuth);

const fail = (res, error, fallback) => {
  if (error instanceof ShippingInputError) {
    return res.status(400).json({ status: "error", message: error.message, ...(error.field ? { field: error.field } : {}) });
  }
  if (error instanceof AddressError) return res.status(error.status).json({ status: "error", message: error.message });
  return serverError(res, error, fallback);
};

addressesRouter.get("/", async (req, res) => {
  try {
    return res.json({ status: "success", payload: await listAddresses(req.user.id) });
  } catch (error) {
    return fail(res, error, "No pudimos leer tus direcciones. Probá de nuevo");
  }
});

addressesRouter.post("/", async (req, res) => {
  try {
    const payload = await addAddress(req.user.id, readSavedAddress(req.body));
    return res.status(201).json({ status: "success", message: "Dirección guardada", payload });
  } catch (error) {
    return fail(res, error, "No pudimos guardar la dirección. Probá de nuevo");
  }
});

addressesRouter.put("/:aid", async (req, res) => {
  try {
    const payload = await updateAddress(req.user.id, req.params.aid, readSavedAddress(req.body));
    return res.json({ status: "success", message: "Dirección actualizada", payload });
  } catch (error) {
    return fail(res, error, "No pudimos guardar los cambios. Probá de nuevo");
  }
});

// La principal es la que el checkout propone.
addressesRouter.put("/:aid/principal", async (req, res) => {
  try {
    await makePrincipal(req.user.id, req.params.aid);
    return res.json({ status: "success", message: "Es tu dirección principal" });
  } catch (error) {
    return fail(res, error, "No pudimos cambiar la principal. Probá de nuevo");
  }
});

addressesRouter.delete("/:aid", async (req, res) => {
  try {
    await removeAddress(req.user.id, req.params.aid);
    return res.json({ status: "success", message: "Dirección borrada" });
  } catch (error) {
    return fail(res, error, "No pudimos borrar la dirección. Probá de nuevo");
  }
});

export default addressesRouter;
