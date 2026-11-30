import { api, toast } from "./app.js";
import { passwordChecks } from "./passwordPolicy.js";

// Mi perfil: valida en el navegador antes de enviar (el servidor vuelve a validar todo),
// envía con el botón deshabilitado y confirma con un aviso, sin recargar la página.

// Marca el primer campo inválido, lo enfoca y muestra el motivo.
const firstInvalid = (form, errorEl) => {
  form.querySelectorAll("[aria-invalid]").forEach((field) => field.removeAttribute("aria-invalid"));
  if (form.checkValidity()) return false;
  const invalid = form.querySelector(":invalid");
  const fieldName = invalid.labels?.[0]?.textContent.trim();
  errorEl.textContent = `${fieldName ? `${fieldName}: ` : ""}${invalid.validationMessage}`;
  invalid.setAttribute("aria-invalid", "true");
  invalid.focus();
  return true;
};

// Un doble clic no manda dos cambios: el botón queda deshabilitado hasta la respuesta.
const sendForm = (form, { url, done }) => {
  const errorEl = form.querySelector("[data-form-error]");
  const submit = form.querySelector('[type="submit"]');
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorEl.textContent = "";
    if (firstInvalid(form, errorEl)) return;
    const label = submit.textContent;
    submit.disabled = true;
    submit.setAttribute("aria-busy", "true");
    submit.textContent = "Guardando…";
    try {
      const data = await api(url, { method: "PUT", body: Object.fromEntries(new FormData(form)) });
      done(data);
      toast(data.message);
    } catch (error) {
      errorEl.textContent = error.message;
    } finally {
      submit.disabled = false;
      submit.removeAttribute("aria-busy");
      submit.textContent = label;
    }
  });
};

const initials = (name) => name.split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase();

// Datos: el menú de la cuenta muestra el nombre nuevo enseguida.
const profileForm = document.querySelector("[data-profile-form]");
sendForm(profileForm, {
  url: "/api/sessions/profile",
  done: ({ payload }) => {
    const name = `${payload.first_name} ${payload.last_name}`;
    profileForm.elements.first_name.value = payload.first_name;
    profileForm.elements.last_name.value = payload.last_name;
    const menuName = document.querySelector(".user-menu__panel strong");
    if (menuName) menuName.textContent = name;
    const chip = document.querySelector(".avatar-chip");
    if (chip) chip.textContent = initials(name);
    // La regla de la contraseña nueva compara contra el nombre actual.
    person.first_name = payload.first_name;
    person.last_name = payload.last_name;
    updateRules();
  },
});

// Contraseña nueva: la misma lista de requisitos que el registro, marcada mientras se escribe.
const passwordForm = document.querySelector("[data-password-form]");
const newPassword = passwordForm.querySelector("[data-password]");
const rulesList = passwordForm.querySelector("[data-password-rules]");
const person = { email: passwordForm.dataset.email, first_name: passwordForm.dataset.firstName, last_name: passwordForm.dataset.lastName };
const updateRules = () => {
  const checks = passwordChecks(newPassword.value, person);
  for (const { id, ok } of checks) {
    const item = rulesList.querySelector(`[data-rule="${id}"]`);
    item.classList.toggle("is-ok", ok);
    item.querySelector("[data-rule-state]").textContent = ok ? ": cumplido" : ": falta";
  }
  const missing = checks.filter((check) => !check.ok);
  newPassword.setCustomValidity(missing.length ? `La contraseña necesita: ${missing.map((check) => check.label.toLowerCase()).join(", ")}` : "");
};
newPassword.addEventListener("input", updateRules);
updateRules();

sendForm(passwordForm, {
  url: "/api/sessions/password",
  done: () => {
    passwordForm.elements.currentPassword.value = "";
    newPassword.value = "";
    updateRules();
  },
});
