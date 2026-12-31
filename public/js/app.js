// Utilidades compartidas por todas las paginas: avisos, llamadas a la API,
// contador del carrito, menu movil y cierre de sesion.

// Avisos a la vista como mucho: el más viejo deja lugar al nuevo, así nunca se apilan fuera de la pantalla.
const MAX_TOASTS = 3;

export const toast = (message, { type = "ok", action } = {}) => {
  const container = document.getElementById("toasts");
  if (!container) return;
  // El mismo aviso no se repite: si ya está a la vista, se reemplaza y vuelve a contar su tiempo.
  [...container.children].find((item) => item.dataset.message === message)?.remove();
  const el = document.createElement("div");
  el.dataset.message = message;
  el.className = `toast${type === "error" ? " toast--error" : ""}`;
  el.textContent = message;
  if (action) {
    const link = document.createElement("a");
    link.href = action.href;
    link.textContent = action.label;
    el.append(link);
  }
  container.append(el);
  while (container.children.length > MAX_TOASTS) container.firstElementChild.remove();
  // Los errores quedan más tiempo: hay que alcanzar a leerlos.
  setTimeout(() => el.remove(), type === "error" ? 7000 : 4000);
};

// Recarga la página en una sección (#id) y muestra el aviso después. Sin almacenamiento, la página
// igual queda al día.
const FLASH = "aviso-al-recargar";
export const reloadWith = (message, id) => {
  try { sessionStorage.setItem(FLASH, message); } catch {}
  window.history.replaceState(null, "", `${window.location.pathname}#${id}`);
  // Sin esto el navegador vuelve a la altura de antes, que ya no es la misma con el formulario cerrado.
  window.history.scrollRestoration = "manual";
  window.location.reload();
};
try {
  const message = sessionStorage.getItem(FLASH);
  sessionStorage.removeItem(FLASH);
  if (message) {
    toast(message);
    const showSection = () => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });
    showSection();
    // Otra vez con las imágenes cargadas, que pueden correr la página.
    window.addEventListener("load", showSection, { once: true });
  }
} catch {}

// Diálogo de confirmación propio (reemplaza a confirm() del navegador): se cierra con Escape,
// con "Cancelar" o tocando fuera, y devuelve true solo si se confirma.
export const confirmDialog = (message, { confirmLabel = "Confirmar", cancelLabel = "Cancelar", danger = false } = {}) =>
  new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "modal confirm";
    dialog.setAttribute("aria-labelledby", "confirm-message");

    const text = document.createElement("p");
    text.id = "confirm-message";
    text.className = "confirm__message";
    text.textContent = message;

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "btn btn--ghost";
    cancel.textContent = cancelLabel;

    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = `btn ${danger ? "btn--danger" : "btn--primary"}`;
    accept.textContent = confirmLabel;

    const actions = document.createElement("div");
    actions.className = "modal__foot";
    actions.append(cancel, accept);
    dialog.append(text, actions);
    document.body.append(dialog);

    const opener = document.activeElement;
    const close = (result) => {
      dialog.close();
      dialog.remove();
      opener?.focus?.();
      resolve(result);
    };
    cancel.addEventListener("click", () => close(false));
    accept.addEventListener("click", () => close(true));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(false); });
    dialog.addEventListener("click", (event) => { if (event.target === dialog) close(false); });

    dialog.showModal();
    // En acciones que no se pueden deshacer el foco arranca en "Cancelar".
    (danger ? cancel : accept).focus();
  });

// fetch a la API con JSON o FormData (archivos); lanza un Error con el mensaje del servidor si falla.
export const api = async (url, { method = "GET", body } = {}) => {
  const isForm = body instanceof FormData;
  const res = await fetch(url, {
    method,
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
    credentials: "same-origin"
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.message || "Ocurrió un error, intenta de nuevo");
    error.status = res.status;
    // Si el error es de un campo del formulario, el servidor dice cuál.
    if (typeof data.field === "string") error.field = data.field;
    throw error;
  }
  return data;
};

export const setCartCount = (count) => {
  const badge = document.getElementById("cart-badge");
  if (!badge) return;
  badge.textContent = count;
  badge.dataset.count = count;
};

export const countItems = (items) => items.reduce((sum, item) => sum + item.quantity, 0);

export const formatMoney = (value) =>
  new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 }).format(value);

// Agrega un producto al carrito del usuario logueado. Si no hay sesion, lleva al login.
export const addToCart = async (pid, quantity = 1) => {
  try {
    const { payload: cart } = await api("/api/carts", { method: "POST" });
    const { payload: items } = await api(`/api/carts/${cart._id}/products/${pid}`, {
      method: "POST",
      body: { quantity }
    });
    setCartCount(countItems(items));
    toast("Producto agregado al carrito", { action: { href: "/cart", label: "Ver carrito" } });
    return true;
  } catch (error) {
    if (error.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return false;
    }
    toast(error.message, { type: "error" });
    return false;
  }
};

// Botones "Agregar" de cualquier pagina: <button data-add-to-cart="ID">
document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-add-to-cart]");
  if (!button) return;
  event.preventDefault();
  const qtyInput = button.dataset.qtyInput ? document.querySelector(button.dataset.qtyInput) : null;
  const quantity = qtyInput ? Number(qtyInput.value) || 1 : 1;
  button.disabled = true;
  await addToCart(button.dataset.addToCart, quantity);
  button.disabled = false;
});

// Corazón de favoritos en tarjetas y detalle: <button data-favorite="ID" aria-pressed="...">.
// Guarda o quita sin recargar. No se deshabilita mientras espera (perdería el foco del
// teclado): un segundo clic en el medio se ignora.
document.addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-favorite]");
  if (!button) return;
  event.preventDefault();
  if (button.dataset.busy) return;
  const id = button.dataset.favorite;
  const saved = button.getAttribute("aria-pressed") === "true";
  button.dataset.busy = "1";
  button.setAttribute("aria-busy", "true");
  try {
    await api(`/api/favorites/${encodeURIComponent(id)}`, { method: saved ? "DELETE" : "POST" });
    // Todos los corazones del producto en la página (el detalle y sus relacionados, por ejemplo).
    document.querySelectorAll("button[data-favorite]").forEach((item) => {
      if (item.dataset.favorite === id) item.setAttribute("aria-pressed", String(!saved));
    });
    document.querySelectorAll("[data-favorite-hint]").forEach((item) => { if (item.dataset.favoriteHint === id) item.hidden = saved; });
    document.querySelectorAll("[data-favorite-offer]").forEach((item) => { if (item.dataset.favoriteOffer === id) item.hidden = !saved; });
    toast(saved ? "Lo quitamos de tus favoritos" : "Guardado en tus favoritos", saved ? {} : { action: { href: "/favoritos", label: "Ver favoritos" } });
  } catch (error) {
    if (error.status === 401) {
      window.location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
      return;
    }
    toast(error.message, { type: "error" });
  } finally {
    delete button.dataset.busy;
    button.removeAttribute("aria-busy");
  }
});

// Aviso "confirma tu email": reenvía el link. El botón queda deshabilitado mientras envía.
document.querySelectorAll("[data-verify-resend]").forEach((button) => button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const data = await api("/api/sessions/verify/resend", { method: "POST" });
    toast(data.message);
  } catch (error) {
    toast(error.message, { type: "error" });
  } finally {
    button.disabled = false;
  }
}));

document.querySelector("[data-logout]")?.addEventListener("click", async () => {
  await api("/api/sessions/logout", { method: "POST" }).catch(() => {});
  window.location.href = "/";
});

// Botón de tema: alterna entre claro y oscuro y recuerda la elección. Sin elección guardada
// manda la preferencia del sistema (y el botón muestra el tema que se ve en ese momento).
const THEME_KEY = "tienda-tema";
const themeToggle = document.querySelector("[data-theme-toggle]");
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
const currentTheme = () => document.documentElement.dataset.theme || (systemDark.matches ? "dark" : "light");
const syncThemeColor = (theme) => {
  document.querySelectorAll("[data-theme-color]").forEach((meta) => {
    meta.media = meta.dataset.themeColor === theme ? "all" : "not all";
  });
};
const paintThemeToggle = () => {
  if (!themeToggle) return;
  const label = currentTheme() === "dark" ? "Cambiar a tema claro" : "Cambiar a tema oscuro";
  themeToggle.setAttribute("aria-label", label);
  themeToggle.title = label;
};
themeToggle?.addEventListener("click", () => {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  // La barra del navegador del celular toma el color del tema elegido.
  syncThemeColor(next);
  // Sin aviso: el cambio se ve en toda la página y el botón cambia de ícono y de etiqueta.
  paintThemeToggle();
});
systemDark.addEventListener("change", paintThemeToggle);
if (document.documentElement.dataset.theme) syncThemeColor(document.documentElement.dataset.theme);
paintThemeToggle();

const navToggle = document.querySelector("[data-nav-toggle]");
navToggle?.addEventListener("click", () => {
  const nav = document.getElementById("main-nav");
  const open = nav.classList.toggle("is-open");
  navToggle.setAttribute("aria-expanded", String(open));
});

// Cierra el menu de usuario al hacer clic afuera.
document.addEventListener("click", (event) => {
  const menu = document.querySelector(".user-menu[open]");
  if (menu && !menu.contains(event.target)) menu.removeAttribute("open");
});

// Volver arriba: aparece después de bajar una pantalla y lleva al principio sin animación si se
// pidió reducir el movimiento. El foco pasa al contenido para seguir con el teclado desde arriba.
const backToTop = document.querySelector("[data-back-to-top]");
if (backToTop) {
  const paintBackToTop = () => { backToTop.hidden = window.scrollY < window.innerHeight; };
  addEventListener("scroll", paintBackToTop, { passive: true });
  paintBackToTop();
  backToTop.addEventListener("click", () => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    document.getElementById("contenido")?.focus({ preventScroll: true });
  });
}
