import { api, toast } from "./app.js";

const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });

// Pide al servidor la dirección de pago de una orden y lleva al comprador a Mercado Pago.
const goToPayment = async (orderId) => {
  const { payload } = await api(`/api/orders/${orderId}/pay`, { method: "POST" });
  window.location.assign(payload.url);
};

// ===== Checkout: forma de entrega, datos de quien recibe y total =====
const form = document.querySelector("[data-checkout-form]");
const confirmButton = document.querySelector("[data-confirm-order]");

if (form) {
  const subtotal = Number(form.dataset.subtotal) || 0;
  const costOut = document.querySelector("[data-shipping-cost]");
  const totalOut = document.querySelector("[data-total]");
  const sections = form.querySelectorAll("[data-for-kinds]");
  const selected = () => form.querySelector('input[name="method"]:checked');
  const zone = () => form.elements.province.selectedOptions[0]?.dataset.zone || "";

  // El costo que se ve sale de las tarifas que mandó el servidor; el que se cobra lo calcula él.
  const currentCost = () => (selected() ? costFor(selected()) : null);

  const costFor = (radio) => {
    if (radio.dataset.kind === "retiro") return 0;
    if (!zone()) return null;
    const value = radio.dataset[`cost${zone()[0].toUpperCase()}${zone().slice(1)}`];
    return value === "" || value === undefined ? null : Number(value);
  };

  const render = () => {
    // Con la provincia elegida, cada opción muestra su precio para esa zona en lugar de "desde".
    if (zone()) {
      form.querySelectorAll('input[name="method"]').forEach((radio) => {
        const cost = costFor(radio);
        const out = radio.closest(".ship-option").querySelector("[data-option-price]");
        out.textContent = cost === null ? "No disponible" : cost === 0 ? "Gratis" : money.format(cost);
      });
    }
    const kind = selected()?.dataset.kind ?? "";
    // Lo que no corresponde a la forma elegida se oculta y se deshabilita: no se valida ni se envía.
    sections.forEach((section) => {
      const show = section.dataset.forKinds.split(" ").includes(kind);
      section.hidden = !show;
      if ("disabled" in section) section.disabled = !show;
    });
    const cost = currentCost();
    if (cost === null) {
      costOut.textContent = selected() ? "Elegí la provincia" : "Elegí cómo recibirla";
      totalOut.textContent = money.format(subtotal);
    } else {
      costOut.textContent = cost === 0 ? "Gratis" : money.format(cost);
      totalOut.textContent = money.format(subtotal + cost);
    }
  };

  const errorFor = (name) => form.querySelector(`[data-error-for="${name}"]`);
  const clearError = (name) => {
    const field = form.elements[name];
    const target = field instanceof RadioNodeList ? null : field;
    target?.removeAttribute("aria-invalid");
    const out = errorFor(name);
    if (out) { out.hidden = true; out.textContent = ""; }
  };
  const showError = (name, message) => {
    const field = form.elements[name];
    const out = errorFor(name);
    if (out) { out.textContent = message; out.hidden = false; }
    const target = field instanceof RadioNodeList ? field[0] : field;
    if (!(field instanceof RadioNodeList)) target?.setAttribute("aria-invalid", "true");
    target?.focus();
  };

  // Mensajes propios para los campos que valida el navegador.
  const MESSAGES = {
    method: "Elegí cómo querés recibir la compra",
    name: "Escribí el nombre de quien recibe",
    phone: "Escribí un teléfono con código de área",
    province: "Elegí la provincia",
    city: "Escribí la localidad",
    postalCode: "El código postal tiene 4 números (o el formato B1234ABC)",
    street: "Escribí la calle",
    number: "Escribí la altura",
  };
  const firstInvalid = () => {
    if (!selected()) return "method";
    const fields = [...form.elements].filter((field) => field.name && field.name !== "method" && !field.disabled && field.willValidate);
    return fields.find((field) => !field.checkValidity())?.name ?? null;
  };

  form.addEventListener("change", (event) => {
    if (event.target.name) clearError(event.target.name);
    render();
  });
  form.addEventListener("input", (event) => { if (event.target.name) clearError(event.target.name); });

  // Forma de pago: Mercado Pago (de fábrica) o transferencia, si la tienda la ofrece.
  const paymentMethod = () => form.querySelector('input[name="paymentMethod"]:checked')?.value ?? "mercadopago";
  const buttonLabel = () => (paymentMethod() === "transferencia" ? "Reservar y ver los datos para transferir" : "Pagar con Mercado Pago");
  const resetButton = () => {
    confirmButton.disabled = false;
    confirmButton.textContent = buttonLabel();
  };
  form.addEventListener("change", (event) => {
    if (event.target.name === "paymentMethod" && confirmButton && !confirmButton.disabled) confirmButton.textContent = buttonLabel();
  });

  // Revisar la compra → crea la orden (reserva el stock) → paga en Mercado Pago.
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!confirmButton || confirmButton.disabled) return;
    const invalid = firstInvalid();
    if (invalid) {
      showError(invalid, MESSAGES[invalid] ?? "Revisá este dato");
      return;
    }
    const shipping = { method: selected().value };
    for (const field of form.elements) {
      if (field.name && !["method", "paymentMethod"].includes(field.name) && !field.disabled && field.value.trim()) shipping[field.name] = field.value.trim();
    }

    // Deshabilitado durante el pedido: un doble clic no manda dos compras.
    confirmButton.disabled = true;
    confirmButton.textContent = paymentMethod() === "transferencia" ? "Reservando…" : "Preparando el pago…";
    let order;
    try {
      ({ payload: order } = await api("/api/orders", { method: "POST", body: { shipping, paymentMethod: paymentMethod() } }));
    } catch (error) {
      if (error.field && errorFor(error.field)) showError(error.field, error.message);
      else toast(error.message, { type: "error" });
      resetButton();
      return;
    }
    // Transferencia: la compra muestra la cuenta y el formulario del comprobante.
    if (order.payment?.provider === "transferencia") {
      window.location.assign(`/orders/${order._id}?nueva=1`);
      return;
    }
    try {
      await goToPayment(order._id);
    } catch {
      // La orden ya existe y el stock está reservado: desde su detalle se puede reintentar el pago.
      window.location.assign(`/orders/${order._id}?nueva=1`);
    }
  });

  render();
}

// Detalle de una compra pendiente: "Pagar con Mercado Pago".
const payButton = document.querySelector("[data-pay-order]");
payButton?.addEventListener("click", async () => {
  payButton.disabled = true;
  payButton.textContent = "Abriendo Mercado Pago…";
  try {
    await goToPayment(payButton.dataset.payOrder);
  } catch (error) {
    toast(error.message, { type: "error" });
    payButton.disabled = false;
    payButton.textContent = "Pagar con Mercado Pago";
  }
});

// Número de seguimiento, CBU, alias o monto: copiarlo para pegarlo en otro lado.
document.querySelectorAll("[data-copy]").forEach((button) => {
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      toast(`${button.dataset.copyLabel ?? "Número de seguimiento"} copiado`);
    } catch {
      toast("No se pudo copiar: selecciónalo y cópialo a mano", { type: "error" });
    }
  });
});

// Panel: avanzar el envío de una compra (despachar, listo para retirar, entregado).
document.querySelectorAll("[data-ship-action]").forEach((actionForm) => {
  actionForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = actionForm.querySelector('button[type="submit"]');
    const body = { status: actionForm.dataset.shipAction };
    if (actionForm.elements.trackingNumber) body.trackingNumber = actionForm.elements.trackingNumber.value;
    button.disabled = true;
    try {
      await api(`/api/orders/${actionForm.dataset.order}/shipping`, { method: "PATCH", body });
      window.location.reload();
    } catch (error) {
      toast(error.message, { type: "error" });
      button.disabled = false;
    }
  });
});
