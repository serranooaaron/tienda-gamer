import { api, confirmDialog, toast } from "./app.js";

// Usuarios y roles: da o quita el rol de ventas y despacho. Pide confirmación porque cambia lo
// que esa persona puede ver (todas las ventas, con nombres y direcciones de los compradores).
// El servidor vuelve a comprobar todo; al terminar se recarga la página para mostrar el
// equipo y el historial al día.
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-set-role]");
  if (!button) return;

  const role = button.dataset.setRole;
  const email = button.dataset.email;
  const ok = await confirmDialog(
    role === "ventas"
      ? `${email} va a poder ver todas las ventas, con los datos de envío de cada comprador, y despachar compras. ¿Le das el rol de ventas?`
      : `${email} deja de ver el panel de ventas y envíos. ¿Le quitás el rol?`,
    { confirmLabel: role === "ventas" ? "Dar rol de ventas" : "Quitar el rol", danger: role !== "ventas" },
  );
  if (!ok) return;

  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Guardando…";
  try {
    const result = await api(`/api/users/${button.dataset.user}/role`, { method: "PATCH", body: { role } });
    toast(result.message);
    setTimeout(() => window.location.reload(), 600);
  } catch (error) {
    toast(error.message, { type: "error" });
    button.disabled = false;
    button.textContent = label;
  }
});
