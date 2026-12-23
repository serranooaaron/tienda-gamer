// Roles de la tienda y qué puede hacer cada uno.
//
// - user (Comprador): compra, ve sus compras y pide el arrepentimiento.
// - ventas (Ventas y despacho): además ve todas las ventas y el detalle de cualquier compra, y
//   avanza los envíos. No toca el catálogo, los precios ni los ajustes de la tienda.
// - admin (Administrador general): todo lo anterior más el catálogo, los ajustes (cuotas y
//   tarifas de envío) y quién tiene el rol de ventas.
//
// Los valores "user" y "admin" son los que ya había en la base: las cuentas existentes no cambian.
export const ROLES = ["user", "ventas", "admin"];

export const ROLE_LABELS = {
  user: "Comprador",
  ventas: "Ventas y despacho",
  admin: "Administrador general",
};

// Quienes trabajan en la tienda y entran al panel.
export const STAFF_ROLES = ["ventas", "admin"];

// Roles que el administrador asigna desde el panel. Un administrador general nuevo se crea con
// `npm run seed` con las variables del administrador (ver seed.js): desde el panel no se puede
// dar ni quitar.
export const ASSIGNABLE_ROLES = ["user", "ventas"];

export const isStaff = (role) => STAFF_ROLES.includes(role);
export const isAdminRole = (role) => role === "admin";
export const roleLabel = (role) => ROLE_LABELS[role] ?? ROLE_LABELS.user;

// Primera página del panel para cada rol.
export const panelHome = (role) => (isAdminRole(role) ? "/admin" : isStaff(role) ? "/admin/ventas" : null);
