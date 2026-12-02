// Los filtros de orden, cantidad, stock y de la ficha se aplican al cambiar, sin tocar "Buscar".
document.querySelectorAll("[data-autosubmit]").forEach((el) =>
  el.addEventListener("change", () => el.form.requestSubmit())
);

// Los campos vacíos ("Todas") no viajan en la URL: queda /products?category=mouse&brand=Razer
// en lugar de una lista de parámetros vacíos.
document.querySelector("[data-catalog-form]")?.addEventListener("formdata", (event) => {
  for (const [name, value] of [...event.formData]) if (value === "") event.formData.delete(name);
});

// Barra lateral: en celular y tablet arranca plegada para que se vean los productos, salvo que
// haya una categoría o un filtro elegido. En escritorio queda siempre abierta. Sin JavaScript, abierta.
const sidePanel = document.querySelector("[data-side-panel]");
const narrow = matchMedia("(max-width: 900px)");
const placeSidePanel = () => {
  if (!sidePanel) return;
  sidePanel.open = !narrow.matches || sidePanel.hasAttribute("data-active");
};
placeSidePanel();
narrow.addEventListener("change", placeSidePanel);

// Grilla o lista: la elección se guarda y theme.js la aplica antes de pintar la próxima página.
const VIEW_KEY = "tienda-vista";
const viewToggle = document.querySelector("[data-view-toggle]");
if (viewToggle) {
  const buttons = [...viewToggle.querySelectorAll("[data-view-option]")];
  const paint = () => {
    const current = document.documentElement.dataset.view === "list" ? "list" : "grid";
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.viewOption === current));
  };
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const view = button.dataset.viewOption;
      if (view === "list") document.documentElement.dataset.view = "list";
      else delete document.documentElement.dataset.view;
      try { localStorage.setItem(VIEW_KEY, view); } catch {}
      paint();
    });
  }
  viewToggle.hidden = false;
  paint();
}
