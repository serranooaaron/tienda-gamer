// Botón de arrepentimiento: envía el pedido de la compra elegida y muestra el número de trámite.
import { api } from "./app.js";

const form = document.querySelector("[data-withdrawal]");
const done = document.querySelector("[data-withdrawal-done]");
const errorEl = form?.querySelector("[data-withdrawal-error]");

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const orderId = form.elements.order?.value;
  if (!orderId) return;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Enviando…";
  errorEl.hidden = true;
  try {
    const { payload } = await api(`/api/orders/${orderId}/arrepentimiento`, {
      method: "POST",
      body: { reason: form.elements.reason.value },
    });
    const outcome = payload.cancelled
      ? (payload.wasSubmitted
        ? "La cancelamos y los productos volvieron al stock. Si tu transferencia se acreditó, te la devolvemos a la cuenta de origen."
        : "Como no estaba pagada, la cancelamos y los productos volvieron al stock.")
      : `Vamos a gestionar el reintegro ${payload.byTransfer ? "con una transferencia a la cuenta de origen" : "por Mercado Pago"} y te avisamos cuando esté hecho.`;
    done.textContent = `Listo: registramos el arrepentimiento de la compra ${payload.orderCode}. Tu número de trámite es ${payload.code}. ${outcome} También te lo enviamos por email.`;
    form.hidden = true;
    done.hidden = false;
    done.focus();
  } catch (error) {
    errorEl.textContent = error.message;
    errorEl.hidden = false;
    button.disabled = false;
    button.textContent = "Pedir el arrepentimiento";
  }
});
