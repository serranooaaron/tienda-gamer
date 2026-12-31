import { api, toast } from "./app.js";
import { ADDRESS_FIELDS, ADDRESS_MESSAGES, fieldErrors } from "./addressFields.js";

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
  // Cupón aplicado: { code, amount } con el descuento que calculó el servidor, o null.
  let coupon = null;
  const selected = () => form.querySelector('input[name="method"]:checked');
  const zone = () => form.elements.province.selectedOptions[0]?.dataset.zone || "";

  // ----- Direcciones guardadas: elegir una copia sus datos en los campos, que quedan ocultos y se
  // mandan igual que si se hubieran escrito. El servidor los valida como siempre.
  const savedAddress = () => form.querySelector('input[name="savedAddress"]:checked');
  // Un error en un campo de la dirección elegida los vuelve a mostrar para corregirlo.
  let correcting = false;
  const usingSaved = () => Boolean(savedAddress()?.value) && !correcting;
  // Lo escrito en "Otra dirección", para no perderlo al mirar una guardada y volver.
  let draft = null;
  const readFields = () => Object.fromEntries(ADDRESS_FIELDS.map((name) => [name, form.elements[name].value]));
  const fillFields = (values) => {
    for (const name of ADDRESS_FIELDS) {
      if (values[name] !== undefined) form.elements[name].value = values[name];
      clearError(name);
    }
  };
  // Una dirección nueva empieza vacía, con el contacto que propuso la página y no el de la última elegida.
  const blank = {
    name: form.elements.name.defaultValue, phone: form.elements.phone.defaultValue,
    street: "", number: "", floor: "", city: "", province: "", postalCode: "", notes: "",
  };
  let lastAddress = savedAddress()?.value ?? "";
  const applyAddress = () => {
    const chosen = savedAddress();
    if (!lastAddress) draft = readFields();
    correcting = false;
    lastAddress = chosen.value;
    fillFields(chosen.value ? chosen.dataset : (draft ?? blank));
  };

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
      const hiddenBySaved = "addressFields" in section.dataset && usingSaved();
      section.hidden = !show || hiddenBySaved;
      if ("disabled" in section) section.disabled = !show;
    });
    const cost = currentCost();
    const products = subtotal - (coupon?.amount ?? 0);
    if (cost === null) {
      costOut.textContent = selected() ? "Elegí la provincia" : "Elegí cómo recibirla";
      totalOut.textContent = money.format(products);
    } else {
      costOut.textContent = cost === 0 ? "Gratis" : money.format(cost);
      totalOut.textContent = money.format(products + cost);
    }
    renderCoupon();
  };

  // ----- Cupón
  const couponForm = document.querySelector("[data-coupon-form]");
  const couponInput = couponForm?.elements.code;
  const couponError = document.querySelector("[data-coupon-error]");
  const couponApplied = document.querySelector("[data-coupon-applied]");
  const discountRow = document.querySelector("[data-discount-row]");

  function renderCoupon() {
    if (!couponForm) return;
    couponForm.hidden = Boolean(coupon);
    couponApplied.hidden = !coupon;
    discountRow.hidden = !coupon;
    if (coupon) {
      couponApplied.querySelector("[data-coupon-text]").textContent = `Cupón ${coupon.code}: ${coupon.label}`;
      discountRow.querySelector("[data-discount-code]").textContent = coupon.code;
      discountRow.querySelector("[data-discount]").textContent = `−${money.format(coupon.amount)}`;
    }
  }
  const showCouponError = (message) => {
    couponError.textContent = message;
    couponError.hidden = false;
    couponInput.setAttribute("aria-invalid", "true");
  };
  const clearCouponError = () => {
    couponError.hidden = true;
    couponError.textContent = "";
    couponInput.removeAttribute("aria-invalid");
  };

  couponInput?.addEventListener("input", clearCouponError);
  couponForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = couponInput.value.trim();
    if (!code) {
      showCouponError("Escribí el código del cupón");
      couponInput.focus();
      return;
    }
    const button = couponForm.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const { payload } = await api("/api/coupons/check", { method: "POST", body: { code } });
      coupon = payload;
      clearCouponError();
      render();
      toast(`Cupón ${payload.code} aplicado`);
      couponApplied.querySelector("[data-coupon-remove]").focus();
    } catch (error) {
      showCouponError(error.message);
      couponInput.focus();
    } finally {
      button.disabled = false;
    }
  });
  document.querySelector("[data-coupon-remove]")?.addEventListener("click", () => {
    coupon = null;
    render();
    couponInput.value = "";
    couponInput.focus();
  });

  const errors = fieldErrors(form);
  function clearError(name) { errors.clear(name); }
  const showError = (name, message) => {
    if (usingSaved() && form.elements[name]?.closest?.("[data-address-fields]")) {
      correcting = true;
      render();
    }
    errors.show(name, message);
  };

  const MESSAGES = { ...ADDRESS_MESSAGES, method: "Elegí cómo querés recibir la compra" };
  const firstInvalid = () => {
    if (!selected()) return "method";
    const fields = [...form.elements].filter((field) => field.name && field.name !== "method" && !field.disabled && field.willValidate);
    return fields.find((field) => !field.checkValidity())?.name ?? null;
  };

  form.addEventListener("change", (event) => {
    if (event.target.name) clearError(event.target.name);
    if (event.target.name === "savedAddress") applyAddress();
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
    for (const name of ADDRESS_FIELDS) {
      const field = form.elements[name];
      // Un campo de un grupo deshabilitado no corresponde a la forma de entrega elegida.
      if (!field.matches(":disabled") && field.value.trim()) shipping[name] = field.value.trim();
    }
    const saveAddress = Boolean(form.elements.saveAddress?.checked) && !usingSaved();

    // Deshabilitado durante el pedido: un doble clic no manda dos compras.
    confirmButton.disabled = true;
    confirmButton.textContent = paymentMethod() === "transferencia" ? "Reservando…" : "Preparando el pago…";
    let order;
    try {
      ({ payload: order } = await api("/api/orders", { method: "POST", body: { shipping, paymentMethod: paymentMethod(), ...(saveAddress ? { saveAddress } : {}), ...(coupon ? { coupon: coupon.code } : {}) } }));
    } catch (error) {
      // El cupón pudo agotarse o vencer entre que se aplicó y se confirmó: se quita y se avisa.
      if (error.field === "coupon" && couponForm) {
        coupon = null;
        render();
        showCouponError(error.message);
        couponInput.focus();
      } else if (error.field && errors.has(error.field)) showError(error.field, error.message);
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

  // Al volver atrás, el navegador puede recordar otra dirección elegida: los campos la siguen.
  if (savedAddress()?.value) fillFields(savedAddress().dataset);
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
