// Preguntas frecuentes: buscador que filtra mientras se escribe (sin tildes ni mayúsculas)
// y apertura de la pregunta que llega en el enlace (#id). Sin JavaScript se ven todas.
const normalize = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const input = document.querySelector("[data-faq-search]");
const items = [...document.querySelectorAll("[data-faq-item]")];
const sections = [...document.querySelectorAll("[data-faq-section]")];
const count = document.querySelector("[data-faq-count]");
const empty = document.querySelector("[data-faq-empty]");

const filter = () => {
  const words = normalize(input.value).split(/\s+/).filter(Boolean);
  let visible = 0;
  for (const item of items) {
    const match = words.every((word) => item.dataset.faqText.includes(word));
    item.hidden = !match;
    // Con búsqueda, las coincidencias se abren para leerlas sin un toque más.
    item.open = Boolean(words.length) && match && words.join("").length >= 3;
    if (match) visible += 1;
  }
  for (const section of sections) section.hidden = !section.querySelector("[data-faq-item]:not([hidden])");
  empty.hidden = visible > 0;
  count.textContent = words.length ? `${visible} ${visible === 1 ? "pregunta" : "preguntas"}` : "";
};

input?.addEventListener("input", filter);
document.querySelector("[data-faq-clear]")?.addEventListener("click", () => {
  input.value = "";
  filter();
  input.focus();
});

// Enlace directo a una pregunta (/ayuda#garantia): se abre y se lleva a la vista.
const openFromHash = () => {
  // Sin "#" en la dirección no hay nada que abrir (con && quedaba un texto vacío y .matches fallaba).
  const target = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
  if (target?.matches("[data-faq-item]")) {
    target.open = true;
    target.querySelector("summary").focus();
  }
};
window.addEventListener("hashchange", openFromHash);
openFromHash();
