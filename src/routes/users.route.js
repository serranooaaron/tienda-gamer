import express from "express";
import { requireAdmin } from "../middlewares/auth.middleware.js";
import { UsersError, changeRole } from "../services/users.service.js";
import { roleLabel } from "../utils/roles.js";
import { serverError } from "../utils/errorResponses.js";

// Cuentas de la tienda, solo para el administrador general.
const usersRouter = express.Router();

// Cambia el rol de una cuenta: { role: "ventas" } o { role: "user" }.
usersRouter.patch("/:uid/role", requireAdmin, async (req, res) => {
  try {
    const { user, changed } = await changeRole({ actor: req.user, userId: req.params.uid, role: req.body?.role, ip: req.ip });
    return res.json({
      status: "success",
      message: changed ? `${user.email} ahora es ${roleLabel(user.role)}` : `${user.email} ya era ${roleLabel(user.role)}`,
      payload: { id: user._id, email: user.email, role: user.role, roleLabel: roleLabel(user.role) },
    });
  } catch (error) {
    if (error instanceof UsersError) return res.status(error.status).json({ status: "error", message: error.message });
    return serverError(res, error, "No pudimos cambiar el rol. Probá de nuevo");
  }
});

export default usersRouter;
