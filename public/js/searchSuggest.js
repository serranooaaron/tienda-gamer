// Sugerencias del buscador del catálogo, con el patrón combobox + listbox de ARIA:
// - al escribir 2 letras o más, pide /api/products/suggest (con una pausa corta entre teclas);
// - flechas arriba y abajo recorren la lista, Enter abre la opción elegida y Escape la cierra;
// - sin opción elegida, Enter busca como siempre.
// Todo se arma con textContent: nada de lo que viene del servidor se interpreta como HTML.
const box = document.querySelector("[data-search-suggest]");

if (box) {
  const input = box.querySelector("input");
  const panel = box.querySelector('[role="listbox"]');
  const status = box.querySelector("[data-suggest-status]");
  const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
  const MIN = 2;
  const WAIT_MS = 180;

  let timer = null;
  let controller = null;
  let options = [];
  let active = -1;

  const close = () => {
    panel.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    active = -1;
  };

  const setActive = (index) => {
    options.forEach((option, i) => option.setAttribute("aria-selected", String(i === index)));
    active = index;
    if (index < 0) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    input.setAttribute("aria-activedescendant", options[index].id);
    options[index].scrollIntoView({ block: "nearest" });
  };

  const option = (id, href, build) => {
    const link = document.createElement("a");
    link.id = `q-suggestion-${id}`;
    link.className = "search-suggest__option";
    link.href = href;
    link.setAttribute("role", "option");
    link.setAttribute("aria-selected", "false");
    link.tabIndex = -1;
    build(link);
    return link;
  };

  const group = (label, items) => {
    const wrap = document.createElement("div");
    wrap.setAttribute("role", "group");
    const title = document.createElement("p");
    title.className = "search-suggest__group";
    title.id = `q-group-${label}`;
    title.textContent = label;
    wrap.setAttribute("aria-labelledby", title.id);
    wrap.append(title, ...items);
    return wrap;
  };

  const text = (tag, className, value) => {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = value;
    return el;
  };

  const render = ({ q, products, categories, brands }) => {
    let n = 0;
    const blocks = [];
    if (products.length) {
      blocks.push(group("Productos", products.map((product) => option(n++, product.href, (link) => {
        const img = document.createElement("img");
        img.src = product.thumbnail;
        img.alt = "";
        img.width = 40;
        img.height = 40;
        img.loading = "lazy";
        const body = document.createElement("span");
        body.className = "search-suggest__body";
        body.append(
          text("span", "search-suggest__title", product.title),
          text("span", "search-suggest__meta", [product.brand ?? product.category, product.available ? null : "Sin stock"].filter(Boolean).join(" · ")),
        );
        link.append(img, body, text("strong", "search-suggest__price", money.format(product.price)));
      }))));
    }
    if (categories.length) blocks.push(group("Categorías", categories.map((item) => option(n++, item.href, (link) => link.append(text("span", "search-suggest__title", item.label))))));
    if (brands.length) blocks.push(group("Marcas", brands.map((item) => option(n++, item.href, (link) => link.append(text("span", "search-suggest__title", item.label))))));
    // Siempre al final: buscar lo escrito en todo el catálogo.
    blocks.push(option(n++, `/products?q=${encodeURIComponent(q)}`, (link) => {
      link.classList.add("search-suggest__all");
      link.append(text("span", "search-suggest__title", `Buscar “${q}” en todo el catálogo`));
    }));

    panel.replaceChildren(...blocks);
    options = [...panel.querySelectorAll('[role="option"]')];
    const found = products.length + categories.length + brands.length;
    status.textContent = found ? `${found} ${found === 1 ? "sugerencia" : "sugerencias"}. Usá las flechas para recorrerlas.` : "Sin sugerencias para lo que escribiste.";
    panel.hidden = false;
    input.setAttribute("aria-expanded", "true");
    setActive(-1);
  };

  const load = async () => {
    const q = input.value.trim();
    controller?.abort();
    if (q.length < MIN) {
      close();
      status.textContent = "";
      return;
    }
    controller = new AbortController();
    try {
      const res = await fetch(`/api/products/suggest?q=${encodeURIComponent(q)}`, { signal: controller.signal });
      if (!res.ok) throw new Error("sin sugerencias");
      const { payload } = await res.json();
      // Si mientras tanto se siguió escribiendo, esta respuesta ya no sirve.
      if (payload.q !== input.value.trim().replace(/\s+/g, " ")) return;
      render(payload);
    } catch (error) {
      if (error.name !== "AbortError") close();
    }
  };

  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(load, WAIT_MS);
  });

  input.addEventListener("keydown", (event) => {
    const open = !panel.hidden && options.length > 0;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) return load();
      setActive(active < options.length - 1 ? active + 1 : 0);
    } else if (event.key === "ArrowUp") {
      if (!open) return;
      event.preventDefault();
      setActive(active > 0 ? active - 1 : options.length - 1);
    } else if (event.key === "Enter" && open && active >= 0) {
      event.preventDefault();
      window.location.assign(options[active].href);
    } else if (event.key === "Escape" && !panel.hidden) {
      // El primer Escape cierra la lista; el siguiente es el del navegador (borra el texto).
      event.preventDefault();
      close();
    }
  });

  // Al volver al campo con texto, la lista vuelve a aparecer.
  input.addEventListener("focus", () => { if (input.value.trim().length >= MIN && options.length) { panel.hidden = false; input.setAttribute("aria-expanded", "true"); } });
  // Tocar o hacer clic afuera la cierra. Las opciones son links: el clic las abre solo.
  document.addEventListener("pointerdown", (event) => { if (!box.contains(event.target)) close(); });
  input.addEventListener("blur", () => setTimeout(() => { if (!box.contains(document.activeElement)) close(); }, 150));
  // El mouse sobre una opción la marca, igual que las flechas.
  panel.addEventListener("pointermove", (event) => {
    const index = options.indexOf(event.target.closest('[role="option"]'));
    if (index >= 0 && index !== active) setActive(index);
  });
}
