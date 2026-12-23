// Roles desde el panel: el administrador general da o quita el rol de ventas y despacho.
// Cada cambio queda en el registro de cambios (AuditLog) y aplica en el próximo pedido de esa
// persona, porque el rol se lee de la base en cada request (auth.middleware.js).
import mongoose from "mongoose";
import AuditLog from "../models/auditLog.model.js";
import User from "../models/user.model.js";
import { escapeRegex } from "../utils/regex.js";
import { ASSIGNABLE_ROLES, STAFF_ROLES, roleLabel } from "../utils/roles.js";

export class UsersError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SEARCH_LIMIT = 20;
const HISTORY_LIMIT = 20;
const PUBLIC_FIELDS = "first_name last_name email role createdAt";

const toRow = (user, actorId) => ({
  ...user,
  name: `${user.first_name} ${user.last_name}`,
  roleLabel: roleLabel(user.role),
  isSelf: user._id.toString() === actorId,
  // El administrador general no se cambia desde el panel; tampoco la propia cuenta.
  canChange: user.role !== "admin" && user._id.toString() !== actorId,
});

// Equipo de la tienda (ventas y administradores) y, si hay búsqueda, las cuentas cuyo email
// empieza con ese texto. Anclada al principio usa el índice único del email; el texto se
// escapa, así un "(a+)+$" se busca tal cual y no cuelga la base.
export const usersPanel = async ({ q, actorId }) => {
  const query = typeof q === "string" ? q.trim().toLowerCase().slice(0, 80) : "";
  const [staff, results, history] = await Promise.all([
    User.find({ role: mongoose.trusted({ $in: STAFF_ROLES }) }).select(PUBLIC_FIELDS).sort({ role: 1, email: 1 }).lean(),
    query
      ? User.find({ email: mongoose.trusted({ $regex: `^${escapeRegex(query)}` }) }).select(PUBLIC_FIELDS).sort({ email: 1 }).limit(SEARCH_LIMIT).lean()
      : [],
    AuditLog.find({ action: "rol.cambiado" }).sort({ createdAt: -1 }).limit(HISTORY_LIMIT).lean(),
  ]);
  return {
    query,
    staff: staff.map((user) => toRow(user, actorId)),
    results: results.map((user) => toRow(user, actorId)),
    searchFull: results.length === SEARCH_LIMIT,
    history: history.map((entry) => ({ ...entry, beforeLabel: roleLabel(entry.before), afterLabel: roleLabel(entry.after) })),
  };
};

// Cambia el rol de una cuenta entre comprador y ventas. Devuelve la cuenta actualizada.
export const changeRole = async ({ actor, userId, role, ip }) => {
  if (typeof role !== "string" || !ASSIGNABLE_ROLES.includes(role)) {
    throw new UsersError(400, "Desde el panel solo se puede dar o quitar el rol de ventas y despacho");
  }
  if (!mongoose.Types.ObjectId.isValid(userId)) throw new UsersError(404, "Esa cuenta no existe");
  if (String(userId) === actor.id) throw new UsersError(403, "No podés cambiar tu propio rol");

  const current = await User.findById(userId).select(PUBLIC_FIELDS).lean();
  if (!current) throw new UsersError(404, "Esa cuenta no existe");
  if (current.role === "admin") throw new UsersError(403, "El rol de un administrador general no se cambia desde el panel");
  if (current.role === role) return { user: current, changed: false };

  // Condicional al rol leído: si otro administrador lo cambió en el medio, no se pisa.
  const updated = await User.findOneAndUpdate(
    { _id: current._id, role: current.role },
    { $set: { role } },
    { returnDocument: "after", runValidators: true },
  ).select(PUBLIC_FIELDS).lean();
  if (!updated) throw new UsersError(409, "Otra persona cambió esta cuenta recién. Recargá la página");

  await AuditLog.create({
    action: "rol.cambiado",
    actor: actor.id,
    actorEmail: actor.email,
    target: { kind: "usuario", id: updated._id, label: updated.email },
    before: current.role,
    after: role,
    ip: ip ? String(ip).slice(0, 64) : null,
  });
  return { user: updated, changed: true };
};
