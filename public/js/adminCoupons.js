// Panel de cupones: crear uno y activarlo o desactivarlo. El servidor valida todo de nuevo.
import { api, confirmDialog, toast } from "./app.js";

const form = document.querySelector("[data-coupon-create]");

if (form) {
  const valueLabel = form.querySelector("[data-value-label]");
  const percentLabel = valueLabel.textContent;
  const kind = () => form.querySelector('input[name="kind"]:checked')?.value ?? "porcentaje";
  form.addEventListener("change", (event) => {
    if (event.target.name === "kind") valueLabel.textContent = kind() === "porcentaje" ? percentLabel : "Monto en pesos";
  });

  const errorFor = (name) => form.querySelector(`[data-error-for="${name}"]`);
  const clearErrors = () => form.querySelectorAll("[data-error-for]").forEach((out) => {
    out.hidden = true;
    out.textContent = "";
    form.elements[out.dataset.errorFor]?.removeAttribute?.("aria-invalid");
  });
  const showError = (name, message) => {
    const out = errorFor(name);
    if (!out) return toast(message, { type: "error" });
    out.textContent = message;
    out.hidden = false;
    const field = form.elements[name];
    if (field && !(field instanceof RadioNodeList)) {
      field.setAttribute("aria-invalid", "true");
      field.focus();
    }
  };

  form.addEventListener("input", (event) => {
    const out = event.target.name && errorFor(event.target.name);
    if (out) { out.hidden = true; out.textContent = ""; event.target.removeAttribute("aria-invalid"); }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    clearErrors();
    const data = Object.fromEntries(new FormData(form));
    if (!data.code.trim()) return showError("code", "Escribí el código");
    if (!data.value) return showError("value", "Escribí cuánto descuenta");
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    button.textContent = "Creando…";
    try {
      const result = await api("/api/coupons", { method: "POST", body: data });
      toast(result.message);
      window.location.reload();
    } catch (error) {
      if (error.field) showError(error.field, error.message);
      else toast(error.message, { type: "error" });
      button.disabled = false;
      button.textContent = "Crear cupón";
    }
  });
}

// Activar o desactivar. Desactivar pide confirmación: el cupón deja de valer en el acto.
document.querySelectorAll("[data-coupon-toggle]").forEach((button) => button.addEventListener("click", async () => {
  const active = button.dataset.active !== "true";
  if (!active && !(await confirmDialog("¿Desactivar este cupón? Deja de valer en el acto; las compras que ya lo usaron no cambian.", { confirmLabel: "Desactivar", danger: true }))) return;
  button.disabled = true;
  try {
    const result = await api(`/api/coupons/${encodeURIComponent(button.dataset.couponToggle)}`, { method: "PATCH", body: { active } });
    toast(result.message);
    window.location.reload();
  } catch (error) {
    toast(error.message, { type: "error" });
    button.disabled = false;
  }
}));
