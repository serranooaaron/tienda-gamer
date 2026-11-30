// Asistente de compra: burbuja con un panel de conversación guiada, sin IA.
// - "Ayudame a elegir": categoría → presupuesto → marca → hasta 3 productos reales.
// - Preguntas rápidas y texto libre: responde con las preguntas frecuentes de /ayuda.
// Todo el texto se escribe con textContent: nada que venga del servidor se interpreta como HTML.
import { api } from "./app.js";

const root = document.querySelector("[data-assistant]");
if (root) {
  const bubble = root.querySelector("[data-assistant-toggle]");
  const panel = root.querySelector(".assistant__panel");
  const title = root.querySelector("#assistant-title");
  const log = root.querySelector("[data-assistant-log]");
  const choicesBox = root.querySelector("[data-assistant-choices]");
  const askForm = root.querySelector("[data-assistant-ask]");
  const logged = root.dataset.logged === "1";
  const money = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
  const normalize = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // Palabras que aparecen en cualquier pregunta y no ayudan a encontrar la respuesta.
  const STOP_WORDS = new Set(["cuando", "donde", "como", "para", "tengo", "puedo", "quiero", "hago", "esta", "estan", "esto", "este", "porque", "cual", "cuanto", "tiene", "hacer", "sobre", "algo", "necesito"]);
  let started = false;
  let faq = null;

  root.hidden = false;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // Un mensaje en la conversación: del asistente o del usuario (lo que eligió o escribió).
  const say = (content, who = "bot") => {
    const message = el("div", `assistant__msg assistant__msg--${who}`);
    for (const part of [].concat(content)) message.append(typeof part === "string" ? el("p", "", part) : part);
    log.append(message);
    log.scrollTop = log.scrollHeight;
    return message;
  };

  const link = (href, text) => {
    const a = el("a", "assistant__link", text);
    a.href = href;
    return a;
  };

  // Opciones de respuesta rápida. Al elegir una, se muestra como mensaje del usuario y se
  // reemplazan por las siguientes; el foco pasa a la primera opción nueva.
  const choices = (options) => {
    choicesBox.replaceChildren(
      ...options.map(({ label, run }) => {
        const button = el("button", "assistant__choice", label);
        button.type = "button";
        button.addEventListener("click", async () => {
          choicesBox.querySelectorAll("button").forEach((b) => (b.disabled = true));
          say(label, "user");
          try {
            await run();
          } catch {
            say("Algo salió mal al buscar. Prueba de nuevo.");
            choices(mainMenu());
          }
        });
        return button;
      }),
    );
    choicesBox.querySelector("button")?.focus({ preventScroll: true });
  };

  const backToStart = () => ({ label: "Volver al inicio", run: async () => { say("¿Te ayudo con algo más?"); choices(mainMenu()); } });

  const loadFaq = async () => {
    faq ??= (await api("/api/assistant/help")).payload;
    return faq;
  };

  const answer = async (id) => {
    const item = (await loadFaq()).find((entry) => entry.id === id);
    if (!item) return;
    say([...item.a, link(`/ayuda#${item.id}`, "Ver en la ayuda →")]);
    choices([backToStart(), { label: "Ayudame a elegir un producto", run: chooseCategory }]);
  };

  // Paso 1: categorías con productos a la venta.
  const chooseCategory = async () => {
    const categories = (await api("/api/assistant/categories")).payload;
    if (!categories.length) {
      say("Ahora no hay productos con stock. Vuelve a mirar en unos días.");
      return choices([backToStart()]);
    }
    say("¿Qué estás buscando?");
    choices([...categories.map((c) => ({ label: `${c.label} (${c.count})`, run: () => chooseBudget(c.value) })), backToStart()]);
  };

  // Paso 2: presupuesto, con cortes armados con los precios reales de la categoría.
  const chooseBudget = async (category) => {
    const options = (await api(`/api/assistant/options?category=${encodeURIComponent(category)}`)).payload;
    if (!options.budgets.length) return chooseBrand(options, null);
    say("¿Cuánto quieres gastar como máximo?");
    choices([
      ...options.budgets.map((b) => ({ label: `Hasta ${money.format(b.value)} (${b.count})`, run: () => chooseBrand(options, b.value) })),
      { label: "Sin límite", run: () => chooseBrand(options, null) },
    ]);
  };

  // Paso 3: marca, solo si hay más de una para elegir.
  const chooseBrand = async (options, maxPrice) => {
    if (options.brands.length < 2) return showProducts(options.category, maxPrice, null);
    say("¿Prefieres alguna marca?");
    choices([
      ...options.brands.map((b) => ({ label: b.value, run: () => showProducts(options.category, maxPrice, b.value) })),
      { label: "Cualquier marca", run: () => showProducts(options.category, maxPrice, null) },
    ]);
  };

  const productCard = (product) => {
    const card = el("a", "assistant__product");
    card.href = `/products/${product.id}`;
    const img = el("img");
    img.src = product.thumbnail;
    img.alt = "";
    img.loading = "lazy";
    const info = el("span", "assistant__product-info");
    info.append(el("strong", "", product.title));
    info.append(el("span", "", `${product.brand ? `${product.brand} · ` : ""}${money.format(product.price)}`));
    if (product.lastUnits) info.append(el("span", "assistant__product-flag", product.lastUnits === 1 ? "Última unidad" : `Últimas ${product.lastUnits}`));
    card.append(img, info);
    return card;
  };

  // Resultado: hasta 3 productos y el link al catálogo con los mismos filtros.
  const showProducts = async (category, maxPrice, brand) => {
    const params = new URLSearchParams({ category, ...(maxPrice ? { maxPrice } : {}), ...(brand ? { brand } : {}) });
    const { total, products, catalogLink } = (await api(`/api/assistant/products?${params}`)).payload;
    if (!products.length) {
      say("No encontré productos con esas opciones. Prueba con otro presupuesto o marca.");
    } else {
      const list = el("div", "assistant__products");
      list.append(...products.map(productCard));
      say([total > products.length ? `Estos son los más elegidos de ${total}:` : "Esto es lo que encontré:", list, link(catalogLink, "Ver todos en el catálogo →")]);
    }
    choices([{ label: "Buscar otra cosa", run: chooseCategory }, backToStart()]);
  };

  // Menú principal: respuestas rápidas.
  const mainMenu = () => [
    { label: "Ayudame a elegir un producto", run: chooseCategory },
    { label: "¿Cómo pago?", run: () => answer("medios-de-pago") },
    { label: "Envíos", run: () => answer("envios") },
    { label: "Garantía", run: () => answer("garantia") },
    {
      label: "Mis compras",
      run: async () => {
        say(logged ? ["En Mis compras ves el estado de cada compra y puedes pagar las pendientes.", link("/orders", "Ir a Mis compras →")] : ["Para ver tus compras tienes que ingresar a tu cuenta.", link("/login?next=%2Forders", "Ingresar →")]);
        choices([backToStart()]);
      },
    },
  ];

  // Texto libre: busca en las preguntas frecuentes por palabras (sin tildes) y ofrece las mejores.
  askForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = askForm.elements.q.value.trim();
    if (!text) return;
    askForm.elements.q.value = "";
    say(text, "user");
    try {
      // Se compara por la raíz de cada palabra (sus primeras 5 letras): así "rechazaron"
      // encuentra "rechazado" y "pagar" encuentra "pago". Las palabras cortas no cuentan.
      const stems = normalize(text)
        .split(/\W+/)
        .filter((word) => word.length > 3 && !STOP_WORDS.has(word))
        .map((word) => word.slice(0, 5));
      const scored = (await loadFaq())
        .map((item) => {
          // Coincidir con la pregunta vale el doble que coincidir con la respuesta o las palabras clave.
          const question = normalize(item.q);
          const rest = normalize(`${item.a.join(" ")} ${item.keywords}`);
          return { item, score: stems.reduce((sum, stem) => sum + (question.includes(stem) ? 2 : rest.includes(stem) ? 1 : 0), 0) };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score);
      // Solo las que se acercan a la mejor: una coincidencia suelta no se ofrece como respuesta.
      const best = scored[0]?.score ?? 0;
      scored.splice(0, scored.length, ...scored.filter(({ score }) => score >= best * 0.6).slice(0, 3));
      if (!scored.length) {
        say(["No encontré una respuesta para eso.", link("/ayuda", "Ver todas las preguntas →")]);
        return choices(mainMenu());
      }
      say("Esto puede ayudarte:");
      choices([...scored.map(({ item }) => ({ label: item.q, run: () => answer(item.id) })), backToStart()]);
    } catch {
      say("Algo salió mal al buscar. Prueba de nuevo.");
    }
  });

  const open = () => {
    panel.hidden = false;
    bubble.setAttribute("aria-expanded", "true");
    root.classList.add("is-open");
    if (!started) {
      started = true;
      say("¡Hola! Soy el asistente de la tienda. ¿En qué te ayudo?");
      choices(mainMenu());
    }
    title.focus();
  };

  const close = () => {
    panel.hidden = true;
    bubble.setAttribute("aria-expanded", "false");
    root.classList.remove("is-open");
    bubble.focus();
  };

  bubble.addEventListener("click", () => (panel.hidden ? open() : close()));
  root.querySelector("[data-assistant-close]").addEventListener("click", close);
  // Escape cierra el panel y devuelve el foco a la burbuja.
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}
