// Reseñas en el detalle del producto: publicar, editar y borrar la propia, y moderar (administrador).
// El servidor vuelve a comprobar todo. Al terminar se recarga la página en las reseñas, para
// mostrar el promedio y la lista al día.
import { api, confirmDialog, toast } from "./app.js";

const FLASH = "resena-aviso";
const section = document.querySelector("[data-reviews]");
const form = section?.querySelector("[data-review-form]");
const url = `/api/products/${section?.dataset.reviews}/reviews`;

// El aviso sobrevive a la recarga. Sin almacenamiento, la página igual queda al día.
const reload = (message) => {
  try { sessionStorage.setItem(FLASH, message); } catch {}
  window.history.replaceState(null, "", `${window.location.pathname}#resenas`);
  window.location.reload();
};
try {
  const message = sessionStorage.getItem(FLASH);
  sessionStorage.removeItem(FLASH);
  if (message) toast(message);
} catch {}

const showError = (field, message) => {
  const box = form.querySelector(`[data-review-error="${field}"]`);
  if (!box) return false;
  box.textContent = message;
  box.hidden = !message;
  return true;
};

const selected = () => form.querySelector('[name="rating"]:checked');
const showLabel = () => {
  form.querySelector("[data-review-rating-label]").textContent = selected()?.dataset.label ?? "";
};

if (form) {
  showLabel();
  form.addEventListener("change", (event) => {
    if (event.target.name !== "rating") return;
    showError("rating", "");
    showLabel();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showError("rating", "");
    showError("comment", "");
    if (!selected()) {
      showError("rating", "Elegí de 1 a 5 estrellas");
      form.querySelector('[name="rating"]').focus();
      return;
    }
    const button = form.querySelector('[type="submit"]');
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Guardando…";
    try {
      const result = await api(url, { method: "PUT", body: { rating: Number(selected().value), comment: form.elements.comment.value } });
      reload(result.message);
    } catch (error) {
      if (!error.field || !showError(error.field, error.message)) toast(error.message, { type: "error" });
      button.disabled = false;
      button.textContent = label;
    }
  });
}

// Botones que cambian una reseña ya publicada.
const run = async (button, request) => {
  button.disabled = true;
  try {
    reload((await request()).message);
  } catch (error) {
    toast(error.message, { type: "error" });
    button.disabled = false;
  }
};

section?.addEventListener("click", async (event) => {
  const remove = event.target.closest("[data-review-delete]");
  if (remove && await confirmDialog("¿Borramos tu reseña? Después podés escribir otra.", { confirmLabel: "Borrar la reseña", danger: true })) {
    run(remove, () => api(url, { method: "DELETE" }));
  }

  const visibility = event.target.closest("[data-review-visibility]");
  if (!visibility) return;
  const hidden = visibility.dataset.hide === "1";
  const ok = !hidden || await confirmDialog("La reseña deja de verse y de contar en el promedio. Quien la escribió no la va a poder cambiar.", { confirmLabel: "Ocultar la reseña", danger: true });
  if (ok) run(visibility, () => api(`${url}/${visibility.dataset.reviewVisibility}`, { method: "PATCH", body: { hidden } }));
});
