import { api, confirmDialog, toast } from "./app.js";
import { productCatalogFields } from "./productForm.js";
import { reduceImage, sizeLabel } from "./imageResize.js";

const dialog = document.getElementById("product-dialog");
const form = document.getElementById("product-form");
const catalog = productCatalogFields(form);
const errorEl = form.querySelector("[data-form-error]");
const preview = document.getElementById("f-thumbnail-preview");
const thumbSelect = form.elements.thumbnail;
let editingId = null;

// Muestra un aviso despues de recargar la pagina (si el navegador permite sessionStorage).
const FLASH_KEY = "admin-flash";
const reloadWith = (message) => {
  try { sessionStorage.setItem(FLASH_KEY, message); } catch {}
  window.location.reload();
};
try {
  const flash = sessionStorage.getItem(FLASH_KEY);
  if (flash) {
    sessionStorage.removeItem(FLASH_KEY);
    toast(flash);
  }
} catch {}

const updatePreview = () => (preview.src = thumbSelect.value || "");
thumbSelect.addEventListener("change", updatePreview);

// ===== Foto del producto =====
// Nueva foto: elegirla, arrastrarla, pegarla (Ctrl+V) o traerla de un link. El navegador la
// achica (imageResize.js) y la sube; queda elegida en el selector. "Usar el link" no copia nada:
// pone la dirección https tal cual.
const fileInput = form.querySelector("[data-image-upload]");
const uploadLabel = form.querySelector("[data-image-upload-label]");
const uploadStatus = form.querySelector("[data-image-upload-status]");
const dropZone = form.querySelector("[data-image-drop]");
const urlInput = document.getElementById("f-image-url");
const fetchButton = form.querySelector("[data-image-fetch]");
const linkButton = form.querySelector("[data-image-link]");
const deleteButton = form.querySelector("[data-image-delete]");
let imageBusy = false;

const setStatus = (message, { error = false } = {}) => {
  uploadStatus.textContent = message;
  uploadStatus.classList.toggle("is-error", error);
};

// Opción del selector dentro de su grupo (lo crea si no existe) y la deja elegida.
const groupFor = (label, { first = false } = {}) => {
  let group = [...thumbSelect.querySelectorAll("optgroup")].find((item) => item.label === label);
  if (!group) {
    group = document.createElement("optgroup");
    group.label = label;
    if (first) thumbSelect.prepend(group);
    else thumbSelect.append(group);
  }
  return group;
};
const chooseImage = (url, label, groupLabel, { imageId = null, first = false } = {}) => {
  let option = [...thumbSelect.options].find((item) => item.value === url);
  if (!option) {
    option = new Option(label, url);
    if (imageId) option.dataset.imageId = imageId;
    groupFor(groupLabel, { first }).prepend(option);
  }
  thumbSelect.value = url;
  updatePreview();
};

const syncDeleteButton = () => {
  deleteButton.hidden = !thumbSelect.selectedOptions[0]?.dataset.imageId;
};
thumbSelect.addEventListener("change", syncDeleteButton);

const busy = (on, message) => {
  imageBusy = on;
  fileInput.disabled = on;
  fetchButton.disabled = on;
  linkButton.disabled = on;
  uploadLabel.classList.toggle("is-busy", on);
  dropZone.classList.toggle("is-busy", on);
  if (message) setStatus(message);
};

// Achica y sube. sourceUrl: el link de origen, si vino de uno.
const processImage = async (blob, { sourceUrl = null } = {}) => {
  if (imageBusy) return;
  errorEl.textContent = "";
  busy(true, "Achicando la imagen…");
  try {
    const reduced = await reduceImage(blob);
    setStatus("Subiendo…");
    const body = new FormData();
    body.append("image", reduced.blob, reduced.blob.type === "image/webp" ? "foto.webp" : "foto.jpg");
    if (sourceUrl) body.append("sourceUrl", sourceUrl);
    const { payload } = await api("/api/products/images", { method: "POST", body });
    const label = `Recién subida · ${payload.width} × ${payload.height} · ${sizeLabel(payload.size)}${sourceUrl ? " · de un link" : ""}`;
    chooseImage(payload.url, label, "Subidas desde el panel", { imageId: payload.url.split("/").pop().split(".")[0], first: true });
    syncDeleteButton();
    setStatus(`${payload.created ? "Lista" : "Ya estaba subida"}: ${payload.width} × ${payload.height} px, ${sizeLabel(payload.size)} (era ${sizeLabel(reduced.originalSize)}). Guardá el producto para usarla.`);
  } catch (error) {
    setStatus(error.message, { error: true });
  } finally {
    busy(false);
    fileInput.value = "";
  }
};

fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (file) processImage(file);
});

// Arrastrar y soltar sobre el recuadro.
["dragenter", "dragover"].forEach((type) => dropZone.addEventListener(type, (event) => {
  if (![...(event.dataTransfer?.types ?? [])].includes("Files")) return;
  event.preventDefault();
  dropZone.classList.add("is-over");
}));
["dragleave", "drop"].forEach((type) => dropZone.addEventListener(type, () => dropZone.classList.remove("is-over")));
dropZone.addEventListener("drop", (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  processImage(file);
});

// Pegar con Ctrl+V una imagen copiada (de otro sitio, de una captura) en cualquier parte del
// formulario. Un link pegado fuera de los campos de texto va al campo del link.
dialog.addEventListener("paste", (event) => {
  const items = [...(event.clipboardData?.items ?? [])];
  const image = items.find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
  if (image) {
    event.preventDefault();
    processImage(image);
    return;
  }
  const text = event.clipboardData?.getData("text")?.trim() ?? "";
  const inTextField = event.target.closest("input, textarea, [contenteditable]");
  if (!inTextField && /^https:\/\/\S+$/i.test(text)) {
    event.preventDefault();
    urlInput.value = text;
    urlInput.focus();
    setStatus("Link pegado: elegí traerla y guardarla, o usar el link.");
  }
});

const readLink = () => {
  const value = urlInput.value.trim();
  if (!/^https:\/\/\S+$/i.test(value)) {
    setStatus("Pegá el link completo de la imagen (empieza con https://)", { error: true });
    urlInput.setAttribute("aria-invalid", "true");
    urlInput.focus();
    return null;
  }
  urlInput.removeAttribute("aria-invalid");
  return value;
};

// "Traer y guardar": el servidor la descarga (el navegador no puede leer imágenes de otros
// sitios), el navegador la achica y la sube como cualquier otra.
fetchButton.addEventListener("click", async () => {
  const url = readLink();
  if (!url || imageBusy) return;
  busy(true, "Trayendo la imagen…");
  let blob;
  try {
    const res = await fetch("/api/products/images/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      credentials: "same-origin",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || "No pudimos traer la imagen de ese link");
    }
    blob = await res.blob();
  } catch (error) {
    setStatus(error.message, { error: true });
    busy(false);
    return;
  }
  busy(false);
  await processImage(blob, { sourceUrl: url });
  if (!uploadStatus.classList.contains("is-error")) urlInput.value = "";
});

// "Usar el link sin copiar": la dirección https queda como foto del producto tal cual.
linkButton.addEventListener("click", () => {
  const url = readLink();
  if (!url) return;
  chooseImage(url, `Link · ${new URL(url).hostname}`, "Links de otros sitios");
  syncDeleteButton();
  urlInput.value = "";
  setStatus("Link elegido. Si la imagen no se ve en la vista previa, el sitio no deja mostrarla desde otra página: usá \"Traer y guardar\".");
});

// Borrar una foto subida que ya no se usa (el servidor la protege si la usa un producto o una compra).
deleteButton.addEventListener("click", async () => {
  const option = thumbSelect.selectedOptions[0];
  const id = option?.dataset.imageId;
  if (!id) return;
  const ok = await confirmDialog("¿Borrar esta imagen subida? Si la usa un producto o una compra, no se borra.", { confirmLabel: "Borrar", danger: true });
  if (!ok) return;
  try {
    const result = await api(`/api/products/images/${id}`, { method: "DELETE" });
    option.remove();
    thumbSelect.selectedIndex = 0;
    updatePreview();
    syncDeleteButton();
    setStatus(result.message);
  } catch (error) {
    setStatus(error.message, { error: true });
  }
});

const openForm = (product) => {
  editingId = product?._id ?? null;
  form.reset();
  errorEl.textContent = "";
  document.getElementById("product-dialog-title").textContent = editingId ? "Editar producto" : "Nuevo producto";
  if (product) {
    for (const name of ["title", "code", "category", "price", "stock", "description", "thumbnail", "model", "warrantyMonths"]) {
      if (form.elements[name]) form.elements[name].value = product[name] ?? "";
    }
    form.elements.status.checked = product.status;
    form.elements.featured.checked = Boolean(product.featured);
  }
  // La foto actual del producto siempre aparece en el selector, aunque no esté en la lista
  // (por ejemplo, una foto del catálogo de ejemplo o un link): si no, quedaría vacío.
  if (product?.thumbnail && ![...thumbSelect.options].some((option) => option.value === product.thumbnail)) {
    chooseImage(product.thumbnail, `Actual · ${product.thumbnail.replace(/^\/image\//, "")}`, "Foto actual", { first: true });
  }
  if (product?.thumbnail) thumbSelect.value = product.thumbnail;
  setStatus("");
  urlInput.value = "";
  catalog.load(product);
  updatePreview();
  syncDeleteButton();
  dialog.showModal();
  form.elements.title.focus();
};

const rowProduct = (el) => JSON.parse(el.closest("[data-product]").dataset.product);

document.querySelector("[data-new-product]").addEventListener("click", () => openForm(null));
dialog.querySelectorAll("[data-close]").forEach((btn) => btn.addEventListener("click", () => dialog.close()));

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  errorEl.textContent = "";
  if (!form.checkValidity()) {
    const invalid = form.querySelector(":invalid");
    errorEl.textContent = `${invalid.labels?.[0]?.textContent ?? "Campo"}: ${invalid.validationMessage}`;
    invalid.focus();
    return;
  }

  // Tipo, marca y ficha se validan acá con las mismas reglas que el servidor, así el error
  // aparece junto al campo antes de enviar.
  let catalogData;
  try {
    catalogData = catalog.read();
    catalog.markInvalid("");
  } catch (error) {
    errorEl.textContent = error.message;
    catalog.markInvalid(error.message);
    return;
  }

  const data = Object.fromEntries(new FormData(form));
  const body = {
    ...data,
    ...catalogData,
    price: Number(data.price),
    stock: Number(data.stock),
    status: form.elements.status.checked,
    featured: form.elements.featured.checked,
  };

  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    await api(editingId ? `/api/products/${editingId}` : "/api/products", {
      method: editingId ? "PUT" : "POST",
      body,
    });
    reloadWith(editingId ? "Producto actualizado" : "Producto creado");
  } catch (error) {
    errorEl.textContent = error.message;
    submit.disabled = false;
  }
});

document.querySelector(".table").addEventListener("click", async (event) => {
  const target = event.target;

  if (target.closest("[data-edit]")) return openForm(rowProduct(target));

  if (target.closest("[data-delete]")) {
    const product = rowProduct(target);
    if (!(await confirmDialog(`¿Borrar "${product.title}"? Esta acción no se puede deshacer.`, { confirmLabel: "Borrar", danger: true }))) return;
    try {
      await api(`/api/products/${product._id}`, { method: "DELETE" });
      reloadWith("Producto borrado");
    } catch (error) {
      toast(error.message, { type: "error" });
    }
    return;
  }

  const toggle = target.closest("[data-toggle-status]");
  if (toggle) {
    const product = rowProduct(toggle);
    toggle.disabled = true;
    try {
      await api(`/api/products/${product._id}`, { method: "PUT", body: { status: !product.status } });
      reloadWith(product.status ? "Producto pausado" : "Producto publicado");
    } catch (error) {
      toast(error.message, { type: "error" });
      toggle.disabled = false;
    }
  }
});

// Cuotas sin interés: se guardan al instante y la tienda las muestra en la próxima página.
const paymentForm = document.querySelector("[data-payment-settings]");
paymentForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = paymentForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Guardando…";
  try {
    const { payload } = await api("/api/settings/payments", {
      method: "PUT",
      body: { installments: { enabled: paymentForm.elements.enabled.checked, max: Number(paymentForm.elements.max.value) } },
    });
    toast(payload.installments.enabled ? `Cuotas activas: ${payload.installments.max} sin interés` : "Cuotas sin interés desactivadas");
  } catch (error) {
    toast(error.message, { type: "error" });
  } finally {
    button.disabled = false;
    button.textContent = "Guardar";
  }
});
