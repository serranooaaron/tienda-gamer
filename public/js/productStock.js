// Stock en vivo en el detalle del producto: consulta /api/products/:id/stock cada 30 s mientras
// la página está a la vista y, si cambió, actualiza el aviso, el máximo del selector de cantidad
// y el botón de compra. El cambio se anuncia a los lectores de pantalla.
const box = document.querySelector("[data-stock-live]");
if (box) {
  const INTERVAL_MS = 30000;
  const productId = box.dataset.stockLive;
  const badge = box.querySelector("[data-stock-badge]");
  const status = box.querySelector("[data-stock-live-status]");
  const statusText = box.querySelector("[data-stock-live-text]");
  const announce = box.querySelector("[data-stock-live-announce]");
  const buy = document.querySelector(".detail__buy");
  const stepper = document.querySelector("[data-stepper]");
  const qty = document.querySelector("#qty");
  let stock = Number(box.dataset.stock);
  let timer = null;

  const time = () => new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());

  // Mismos textos y colores que la plantilla del servidor.
  const paintBadge = (value) => {
    badge.className = "badge";
    if (value === 0) {
      badge.classList.add("badge--out");
      badge.textContent = "Sin stock";
    } else if (value <= 3) {
      badge.classList.add("badge--warn");
      badge.textContent = value === 1 ? "¡Última unidad!" : `¡Últimas ${value} unidades!`;
    } else {
      badge.classList.add("badge--ok");
      badge.textContent = `En stock · ${value} unidades`;
    }
  };

  // Botón que reemplaza la compra si el producto se agota con la página abierta.
  let soldOut = null;
  const paintBuy = (value) => {
    if (!buy) return;
    buy.hidden = value === 0;
    if (value === 0 && !soldOut) {
      soldOut = document.createElement("button");
      soldOut.className = "btn btn--block";
      soldOut.type = "button";
      soldOut.disabled = true;
      soldOut.textContent = "Producto agotado";
      buy.after(soldOut);
    }
    if (soldOut) soldOut.hidden = value > 0;
    if (value > 0 && stepper && qty) {
      stepper.dataset.max = String(value);
      qty.max = String(value);
      if (Number(qty.value) > value) qty.value = String(value);
    }
  };

  // La página se cargó sin stock y después llegó: hace falta recargar para mostrar la compra.
  let restock = null;
  const offerReload = () => {
    if (restock || buy) return;
    restock = document.createElement("button");
    restock.className = "btn btn--primary btn--block";
    restock.type = "button";
    restock.textContent = "Volvió a haber stock: actualizar la página";
    restock.addEventListener("click", () => location.reload());
    document.querySelector(".detail__info .btn[disabled]")?.replaceWith(restock);
  };

  const describe = (value) => {
    if (value === 0) return "Se agotó este producto.";
    return value === 1 ? "Cambió el stock: queda una unidad." : `Cambió el stock: quedan ${value} unidades.`;
  };

  const refresh = async () => {
    if (document.hidden) return;
    try {
      const response = await fetch(`/api/products/${productId}/stock`, { cache: "no-store", headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(String(response.status));
      const { payload } = await response.json();
      const value = Number(payload?.stock);
      if (!Number.isInteger(value) || value < 0) throw new Error("respuesta inválida");
      if (value !== stock) {
        const wasOut = stock === 0;
        stock = value;
        paintBadge(value);
        paintBuy(value);
        if (wasOut && value > 0) offerReload();
        announce.textContent = describe(value);
      }
      status.classList.remove("is-error");
      statusText.textContent = `Stock en vivo · actualizado ${time()}`;
    } catch {
      // Sin conexión o error del servidor: se avisa y se reintenta en la próxima vuelta.
      status.classList.add("is-error");
      statusText.textContent = "No pudimos actualizar el stock";
    }
  };

  const start = () => {
    clearInterval(timer);
    timer = setInterval(refresh, INTERVAL_MS);
  };

  status.hidden = false;
  statusText.textContent = `Stock en vivo · actualizado ${time()}`;
  start();
  // Al volver a la pestaña se consulta enseguida, sin esperar la próxima vuelta.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return clearInterval(timer);
    refresh();
    start();
  });
}
