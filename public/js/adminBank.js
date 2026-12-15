import { api, confirmDialog, toast } from "./app.js";

// Transferencia bancaria en el panel: activar o apagar, pedir el cambio de datos (con la
// contraseña) y confirmarlo desde el link del email. El servidor vuelve a validar todo.

const showFieldError = (form, field, message) => {
  form.querySelectorAll("[aria-invalid]").forEach((input) => input.removeAttribute("aria-invalid"));
  form.querySelectorAll("[data-error-for]").forEach((out) => { out.hidden = true; out.textContent = ""; });
  const input = field ? form.elements[field] : null;
  const out = field ? form.querySelector(`[data-error-for="${field}"]`) : null;
  if (input && out) {
    input.setAttribute("aria-invalid", "true");
    out.textContent = message;
    out.hidden = false;
    input.focus();
    return true;
  }
  return false;
};

const busy = (button, text) => {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = text;
  return () => { button.disabled = false; button.textContent = label; };
};

// Activar o apagar la transferencia en el checkout.
const enabledForm = document.querySelector("[data-bank-enabled]");
enabledForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const done = busy(enabledForm.querySelector('button[type="submit"]'), "Guardando…");
  try {
    const result = await api("/api/settings/bank/enabled", { method: "PUT", body: { enabled: enabledForm.elements.enabled.checked } });
    toast(result.message);
    setTimeout(() => window.location.reload(), 600);
  } catch (error) {
    toast(error.message, { type: "error" });
    done();
  }
});

// Pedir el cambio: valida lo básico acá y manda; el servidor manda el link por email.
const changeForm = document.querySelector("[data-bank-change]");
changeForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const invalid = [...changeForm.elements].find((field) => field.name && !field.checkValidity());
  if (invalid) {
    showFieldError(changeForm, invalid.name, "Completá este dato");
    return;
  }
  const value = (name) => changeForm.elements[name].value.trim();
  const button = changeForm.querySelector('button[type="submit"]');
  const done = busy(button, "Enviando…");
  try {
    const result = await api("/api/settings/bank/change", {
      method: "POST",
      body: {
        account: { holder: value("holder"), bankName: value("bankName"), cbu: value("cbu"), alias: value("alias"), cuit: value("cuit") },
        password: changeForm.elements.password.value,
      },
    });
    changeForm.elements.password.value = "";
    showFieldError(changeForm, null, "");
    toast(result.message);
  } catch (error) {
    if (!showFieldError(changeForm, error.field, error.message)) toast(error.message, { type: "error" });
    changeForm.elements.password.value = "";
  } finally {
    done();
  }
});

// Página del link del email: confirmar con un clic (y una pregunta más, porque desvía pagos).
const confirmButton = document.querySelector("[data-bank-confirm]");
confirmButton?.addEventListener("click", async () => {
  const ok = await confirmDialog("Desde ahora los compradores van a transferir a la cuenta nueva. ¿La revisaste contra el home banking?", { confirmLabel: "Sí, confirmar" });
  if (!ok) return;
  const done = busy(confirmButton, "Confirmando…");
  try {
    const result = await api("/api/settings/bank/confirm", { method: "POST", body: { token: confirmButton.dataset.bankConfirm } });
    toast(result.message);
    setTimeout(() => window.location.assign("/admin#transferencia"), 900);
  } catch (error) {
    toast(error.message, { type: "error" });
    done();
  }
});
