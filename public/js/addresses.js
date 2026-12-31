// Direcciones guardadas en "Mi perfil": agregar, editar, elegir la principal y borrar. El servidor
// valida todo; al terminar se recarga la página en la sección, con la lista al día.
import { api, confirmDialog, reloadWith, toast } from "./app.js";
import { ADDRESS_FIELDS, ADDRESS_MESSAGES, fieldErrors } from "./addressFields.js";

const section = document.querySelector("[data-addresses]");
const form = section.querySelector("[data-address-form]");
const addButton = section.querySelector("[data-address-new]");
const title = form.querySelector("[data-address-form-title]");
const FIELDS = ["label", ...ADDRESS_FIELDS];
const errors = fieldErrors(form);
const url = "/api/addresses";
const done = ({ message }) => reloadWith(message, "direcciones");

// La dirección que se está editando y el botón que abrió el formulario; null al agregar una.
let editing = null;
let opener = null;

const open = (button, address = null) => {
  editing = address?.addressEdit ?? null;
  opener = button;
  form.reset();
  for (const name of FIELDS) {
    errors.clear(name);
    if (address) form.elements[name].value = address[name] ?? "";
  }
  title.textContent = editing ? "Editar dirección" : "Nueva dirección";
  form.hidden = false;
  if (addButton) addButton.hidden = true;
  form.elements.label.focus();
};

const close = () => {
  form.hidden = true;
  if (addButton) addButton.hidden = false;
  opener?.focus();
};

form.addEventListener("input", (event) => errors.clear(event.target.name));
form.querySelector("[data-address-cancel]").addEventListener("click", close);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const invalid = [...form.elements].find((field) => field.name && !field.checkValidity());
  if (invalid) {
    errors.show(invalid.name, ADDRESS_MESSAGES[invalid.name] ?? "Revisá este dato");
    return;
  }
  // Deshabilitado durante el pedido: un doble clic no manda dos veces lo mismo.
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  button.textContent = "Guardando…";
  try {
    const body = Object.fromEntries(FIELDS.map((name) => [name, form.elements[name].value.trim()]));
    done(await api(editing ? `${url}/${editing}` : url, { method: editing ? "PUT" : "POST", body }));
  } catch (error) {
    if (error.field && errors.has(error.field)) errors.show(error.field, error.message);
    else toast(error.message, { type: "error" });
    button.disabled = false;
    button.textContent = "Guardar dirección";
  }
});

const run = async (button, path, method) => {
  button.disabled = true;
  try {
    done(await api(path, { method }));
  } catch (error) {
    toast(error.message, { type: "error" });
    button.disabled = false;
  }
};

section.addEventListener("click", async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const { addressEdit, addressPrincipal, addressDelete } = button.dataset;
  if (button === addButton) open(button);
  else if (addressEdit) open(button, button.dataset);
  else if (addressPrincipal) run(button, `${url}/${addressPrincipal}/principal`, "PUT");
  else if (addressDelete && await confirmDialog(`¿Borramos "${button.dataset.title}"? Tus compras no cambian.`, { confirmLabel: "Borrar la dirección", danger: true })) {
    run(button, `${url}/${addressDelete}`, "DELETE");
  }
});
