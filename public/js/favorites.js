// Mis favoritos: avisos por producto y quitar de la lista, sin recargar la página.
// El corazón de las tarjetas y el botón "Agregar al carrito" los maneja app.js.
import { api, toast } from "./app.js";

const filled = document.querySelector("[data-favorites-filled]");
const empty = document.querySelector("[data-favorites-empty]");
const counter = document.querySelector("[data-favorites-count]");

// Avisos: si el servidor no acepta el cambio, la casilla vuelve a como estaba.
document.querySelectorAll("[data-favorite-notify]").forEach((input) => input.addEventListener("change", async () => {
  const notify = input.checked;
  input.disabled = true;
  try {
    const data = await api(`/api/favorites/${encodeURIComponent(input.dataset.favoriteNotify)}`, { method: "PATCH", body: { notify } });
    toast(data.message);
  } catch (error) {
    input.checked = !notify;
    toast(error.message, { type: "error" });
  } finally {
    input.disabled = false;
    input.focus();
  }
}));

// Quitar: el producto sale de la lista y el foco pasa al siguiente (o al anterior), así quien
// usa el teclado no vuelve al principio de la página.
document.querySelectorAll("[data-favorite-remove]").forEach((button) => button.addEventListener("click", async () => {
  if (button.dataset.busy) return;
  button.dataset.busy = "1";
  const item = button.closest("[data-favorite-item]");
  try {
    await api(`/api/favorites/${encodeURIComponent(button.dataset.favoriteRemove)}`, { method: "DELETE" });
    const next = item.nextElementSibling ?? item.previousElementSibling;
    item.remove();
    const left = document.querySelectorAll("[data-favorite-item]").length;
    if (counter) counter.textContent = left;
    if (left === 0) {
      filled.hidden = true;
      empty.hidden = false;
      empty.querySelector("a")?.focus();
    } else {
      next?.querySelector("[data-favorite-remove]")?.focus();
    }
    toast("Lo quitamos de tus favoritos");
  } catch (error) {
    delete button.dataset.busy;
    toast(error.message, { type: "error" });
  }
}));
