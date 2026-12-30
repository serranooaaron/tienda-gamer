import { api, confirmDialog, toast } from "./app.js";

// Transferencia en el detalle de la compra: el comprador manda el comprobante; ventas o el
// administrador confirma o rechaza el pago. El servidor vuelve a validar todo.
const MAX_BYTES = 2 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const fieldError = (form, field, message) => {
  form.querySelectorAll("[aria-invalid]").forEach((input) => input.removeAttribute("aria-invalid"));
  form.querySelectorAll("[data-error-for]").forEach((out) => { out.hidden = true; out.textContent = ""; });
  if (!field) return false;
  const input = form.elements[field];
  const out = form.querySelector(`[data-error-for="${field}"]`);
  if (!input || !out) return false;
  input.setAttribute("aria-invalid", "true");
  out.textContent = message;
  out.hidden = false;
  input.focus();
  return true;
};

// Comprador: comprobante y/o número de operación.
const form = document.querySelector("[data-transfer-form]");
form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  // Con el tope de archivos alcanzado, el formulario solo tiene el número de operación.
  const fileInput = form.elements.receipts;
  const files = fileInput ? [...fileInput.files] : [];
  const operation = form.elements.operationNumber.value.trim();
  const maxFiles = Number(fileInput?.dataset.maxFiles) || 1;
  if (!files.length && !operation) {
    return fileInput
      ? fieldError(form, "receipts", "Subí el comprobante o escribí el número de operación")
      : fieldError(form, "operationNumber", "Escribí el número de operación");
  }
  if (files.length > maxFiles) return fieldError(form, "receipts", `Podés subir hasta ${maxFiles} ${maxFiles === 1 ? "archivo" : "archivos"}`);
  if (files.some((file) => !TYPES.includes(file.type))) return fieldError(form, "receipts", "Usá una imagen JPG, PNG o WebP, o un PDF");
  if (files.some((file) => file.size > MAX_BYTES)) return fieldError(form, "receipts", "Cada archivo puede pesar hasta 2 MB");
  if (operation && !/^[A-Za-z0-9-]{4,30}$/.test(operation.replace(/\s+/g, ""))) {
    return fieldError(form, "operationNumber", "Entre 4 y 30 letras, números o guiones");
  }
  fieldError(form, null);

  const body = new FormData();
  files.forEach((file) => body.append("receipts", file));
  if (operation) body.append("operationNumber", operation);
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Mandando…";
  try {
    const result = await api(`/api/orders/${form.dataset.order}/transfer`, { method: "POST", body });
    toast(result.message);
    setTimeout(() => window.location.reload(), 800);
  } catch (error) {
    if (!fieldError(form, error.field, error.message)) toast(error.message, { type: "error" });
    button.disabled = false;
    button.textContent = "Mandar el comprobante";
  }
});

// Ventas o el administrador: confirmar que la plata está en la cuenta.
const confirmButton = document.querySelector("[data-transfer-confirm]");
confirmButton?.addEventListener("click", async () => {
  const ok = await confirmDialog(`¿Viste ${confirmButton.dataset.total} acreditados en la cuenta? Al confirmar, la compra pasa a pagada y se puede preparar.`, { confirmLabel: "Sí, está acreditado" });
  if (!ok) return;
  confirmButton.disabled = true;
  confirmButton.textContent = "Confirmando…";
  try {
    const result = await api(`/api/orders/${confirmButton.dataset.transferConfirm}/transfer/confirm`, { method: "POST", body: { submittedAt: confirmButton.dataset.submitted } });
    toast(result.message);
    setTimeout(() => window.location.reload(), 800);
  } catch (error) {
    toast(error.message, { type: "error" });
    confirmButton.disabled = false;
    confirmButton.textContent = "Confirmar el pago";
  }
});

// Ventas o el administrador: el comprobante no alcanza; el motivo le llega al comprador.
const rejectForm = document.querySelector("[data-transfer-reject]");
rejectForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const reason = rejectForm.elements.reason.value.trim();
  if (reason.length < 5) return fieldError(rejectForm, "reason", "Contale qué falta en al menos 5 caracteres");
  const ok = await confirmDialog("El comprador recibe tu mensaje por email y tiene 24 horas para mandar otro comprobante. ¿Rechazás este?", { confirmLabel: "Rechazar", danger: true });
  if (!ok) return;
  const button = rejectForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const result = await api(`/api/orders/${rejectForm.dataset.transferReject}/transfer/reject`, { method: "POST", body: { reason, submittedAt: rejectForm.dataset.submitted } });
    toast(result.message);
    setTimeout(() => window.location.reload(), 800);
  } catch (error) {
    if (!fieldError(rejectForm, error.field, error.message)) toast(error.message, { type: "error" });
    button.disabled = false;
  }
});

// Ventas o el administrador: cierra el arrepentimiento de una compra pagada por transferencia.
const refundForm = document.querySelector("[data-refund]");
const settleRefund = async (body, question, options) => {
  if (!await confirmDialog(question, options)) return;
  const buttons = refundForm.querySelectorAll("button");
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const result = await api(`/api/orders/${refundForm.dataset.refund}/arrepentimiento/devolucion`, { method: "POST", body });
    toast(result.message);
    setTimeout(() => window.location.reload(), 800);
  } catch (error) {
    if (!fieldError(refundForm, error.field, error.message)) toast(error.message, { type: "error" });
    buttons.forEach((button) => { button.disabled = false; });
  }
};
refundForm?.addEventListener("submit", (event) => {
  event.preventDefault();
  const operationNumber = refundForm.elements.operationNumber.value.trim();
  if (!/^[A-Za-z0-9-]{4,30}$/.test(operationNumber.replace(/\s+/g, ""))) {
    return fieldError(refundForm, "operationNumber", "Escribí el número de la transferencia: entre 4 y 30 letras, números o guiones");
  }
  fieldError(refundForm, null);
  return settleRefund({ credited: true, operationNumber }, `¿Ya transferiste ${refundForm.dataset.total} al comprador? No se puede deshacer y le llega un email.`, { confirmLabel: "Sí, ya la hice" });
});
refundForm?.querySelector("[data-refund-missing]")?.addEventListener("click", () => {
  fieldError(refundForm, null);
  settleRefund({ credited: false }, "¿Revisaste la cuenta y la transferencia no entró? El trámite se cierra sin devolución y el comprador recibe un email.", { confirmLabel: "Sí, no entró" });
});
