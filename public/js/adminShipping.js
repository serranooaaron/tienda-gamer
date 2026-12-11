import { api, toast } from "./app.js";

// Panel de envíos: guarda las formas de entrega activas, sus tarifas por zona, el envío gratis
// y los datos del local. El servidor valida todo de nuevo.
const form = document.querySelector("[data-shipping-settings]");
form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const invalid = [...form.querySelectorAll("input")].find((input) => !input.checkValidity());
  if (invalid) {
    invalid.setAttribute("aria-invalid", "true");
    invalid.focus();
    toast("Revisá los montos: tienen que ser números enteros, sin puntos ni signos", { type: "error" });
    return;
  }
  form.querySelectorAll("[aria-invalid]").forEach((input) => input.removeAttribute("aria-invalid"));

  const methods = {};
  form.querySelectorAll("tr[data-method]").forEach((row) => {
    const method = { enabled: row.querySelector('input[name="enabled"]').checked };
    const rates = row.querySelectorAll("input[name^='rate-']");
    if (rates.length) method.rates = Object.fromEntries([...rates].map((input) => [input.name.slice(5), Number(input.value)]));
    methods[row.dataset.method] = method;
  });

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Guardando…";
  try {
    await api("/api/settings/shipping", {
      method: "PUT",
      body: {
        freeFrom: Number(form.elements.freeFrom.value),
        pickup: { address: form.elements.pickupAddress.value, hours: form.elements.pickupHours.value },
        methods,
      },
    });
    toast("Tarifas guardadas: se aplican a las compras nuevas");
  } catch (error) {
    toast(error.message, { type: "error" });
  } finally {
    button.disabled = false;
    button.textContent = "Guardar tarifas";
  }
});
