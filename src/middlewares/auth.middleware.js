import mongoose from "mongoose";
import { COOKIE_NAME, verifyToken } from "../utils/auth.js";
import RevokedToken from "../models/revokedToken.model.js";
import User from "../models/user.model.js";
import { isEmailVerified } from "../utils/emailVerification.js";
import { STAFF_ROLES, isAdminRole, isStaff, panelHome, roleLabel } from "../utils/roles.js";

const readToken = (token) => {
  try {
    return verifyToken(token);
  } catch {
    return null;
  }
};

// Cuenta del token, o null si ya no existe o si su versión de sesión cambió
// (la contraseña se recuperó después de firmar el token).
const currentAccount = async (payload) => {
  if (!payload || !mongoose.Types.ObjectId.isValid(payload.id)) return null;
  const user = await User.findById(payload.id).select("first_name last_name email role sessionVersion emailVerified").lean();
  if (!user || (user.sessionVersion ?? 0) !== (payload.sv ?? 0)) return null;
  return user;
};

// Lee la cookie en cada request y deja el usuario disponible para rutas y vistas.
// Un token vencido, alterado, de una sesión ya cerrada o anterior a recuperar la contraseña
// no cuenta como sesión. Rol, nombre y email salen de la base: quitar el rol de administrador corta el
// acceso al instante, y un cambio de nombre en "Mi perfil" se ve enseguida en todas las sesiones.
export const attachUser = async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (token) {
      const payload = readToken(token);
      const revoked = payload?.jti ? await RevokedToken.exists({ jti: payload.jti }) : false;
      const account = revoked ? null : await currentAccount(payload);
      if (account) {
        req.user = { ...payload, role: account.role, name: `${account.first_name} ${account.last_name}`, email: account.email, emailVerified: isEmailVerified(account) };
      }
      else res.clearCookie(COOKIE_NAME);
    }
    res.locals.user = req.user || null;
    res.locals.isAdmin = isAdminRole(req.user?.role);
    // Ventas y despacho o administrador: ven el panel (cada uno sus secciones).
    res.locals.isStaff = isStaff(req.user?.role);
    res.locals.panelHome = panelHome(req.user?.role);
    res.locals.roleLabel = req.user ? roleLabel(req.user.role) : null;
    // Aviso "confirma tu email" en todas las páginas mientras falte.
    res.locals.needsVerification = Boolean(req.user && !req.user.emailVerified);
    next();
  } catch (error) {
    next(error);
  }
};

const wantsHtml = (req) => !req.originalUrl.startsWith("/api/");

export const requireAuth = (req, res, next) => {
  if (req.user) return next();
  if (wantsHtml(req)) {
    return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
  return res.status(401).json({ status: "error", message: "Debes iniciar sesion" });
};

// Deja pasar a cualquiera de los roles indicados.
export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) return requireAuth(req, res, next);
  if (roles.includes(req.user.role)) return next();
  if (wantsHtml(req)) return res.status(403).render("error", { code: 403, message: "No tienes permiso para ver esta pagina" });
  return res.status(403).json({ status: "error", message: "No tienes permiso para esta accion" });
};

// Administrador general: catálogo, ajustes de la tienda y roles.
export const requireAdmin = requireRole("admin");
// Ventas y despacho, o administrador: ventas, envíos y detalle de cualquier compra.
export const requireStaff = requireRole(...STAFF_ROLES);

// Comprar y pagar necesitan el email confirmado (las cuentas anteriores a la verificación
// cuentan como confirmadas). Va después de requireAuth.
export const requireVerifiedEmail = (req, res, next) => {
  if (req.user?.emailVerified) return next();
  return res.status(403).json({
    status: "error",
    code: "EMAIL_NOT_VERIFIED",
    message: `Confirma tu email para pagar: te enviamos un link a ${req.user?.email}.`
  });
};
