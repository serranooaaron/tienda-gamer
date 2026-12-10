// Inicio: destacado que rota, cinta de destacados, flechas de categorías y aparición al hacer
// scroll. Todo respeta "reducir movimiento" y sin JavaScript la página se ve completa y quieta.
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ---------- Destacado que rota ----------
const showcase = document.querySelector("[data-showcase]");
const slides = [...(showcase?.querySelectorAll("[data-showcase-slide]") ?? [])];
if (showcase && slides.length > 1) {
  const controls = showcase.querySelector("[data-showcase-controls]");
  const pauseButton = showcase.querySelector("[data-showcase-pause]");
  const dots = [...showcase.querySelectorAll("[data-showcase-dot]")];
  const ROTATE_MS = 6000;
  let current = 0;
  let timer = null;
  let pausedByUser = false;
  let hovering = false;

  const show = (index) => {
    slides[current].hidden = true;
    dots[current]?.removeAttribute("aria-current");
    current = (index + slides.length) % slides.length;
    slides[current].hidden = false;
    dots[current]?.setAttribute("aria-current", "true");
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  const start = () => {
    stop();
    if (pausedByUser || hovering || reduceMotion.matches) return;
    timer = setInterval(() => show(current + 1), ROTATE_MS);
  };
  const paintPause = () => {
    pauseButton.setAttribute("aria-pressed", String(pausedByUser));
    pauseButton.textContent = pausedByUser ? "Reanudar" : "Pausar";
  };

  controls.hidden = false;
  if (reduceMotion.matches) {
    pausedByUser = true;
    paintPause();
  }
  pauseButton.addEventListener("click", () => {
    pausedByUser = !pausedByUser;
    paintPause();
    start();
  });
  dots.forEach((dot, index) => dot.addEventListener("click", () => {
    // Elegir uno a mano detiene la rotación: la persona quiere mirar ese.
    pausedByUser = true;
    paintPause();
    stop();
    show(index);
  }));
  // Se frena mientras se mira (mouse, foco o toque) y sigue al salir.
  showcase.addEventListener("pointerenter", () => { hovering = true; stop(); });
  showcase.addEventListener("pointerleave", () => { hovering = false; start(); });
  showcase.addEventListener("focusin", () => { hovering = true; stop(); });
  showcase.addEventListener("focusout", (event) => {
    if (!showcase.contains(event.relatedTarget)) { hovering = false; start(); }
  });
  reduceMotion.addEventListener("change", () => (reduceMotion.matches ? stop() : start()));
  start();
}

// ---------- Cintas (destacados y bajas de precio) ----------
// Cada cinta tiene su botón de pausa dentro de la misma sección.
for (const marquee of document.querySelectorAll("[data-marquee]")) {
  const marqueePause = marquee.closest("section")?.querySelector("[data-marquee-pause]");
  if (!marqueePause) continue;
  let pausedByUser = false;
  const paint = () => {
    marquee.classList.toggle("is-paused", pausedByUser);
    marqueePause.setAttribute("aria-pressed", String(pausedByUser));
    marqueePause.textContent = pausedByUser ? "Mover la cinta" : "Pausar la cinta";
  };
  // Con "reducir movimiento" la cinta no se mueve (CSS) y el botón no hace falta.
  marqueePause.hidden = reduceMotion.matches;
  marquee.classList.add("is-running");
  marqueePause.addEventListener("click", () => {
    pausedByUser = !pausedByUser;
    paint();
  });
  // Al tocar en el celular la cinta se frena un momento para poder elegir.
  let touchTimer = null;
  marquee.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") return;
    marquee.classList.add("is-touched");
    clearTimeout(touchTimer);
    touchTimer = setTimeout(() => marquee.classList.remove("is-touched"), 3000);
  });
  reduceMotion.addEventListener("change", () => { marqueePause.hidden = reduceMotion.matches; });
}

// ---------- Flechas de categorías ----------
const track = document.querySelector("[data-categories-track]");
const arrows = document.querySelector("[data-categories-arrows]");
if (track && arrows) {
  const prev = arrows.querySelector("[data-categories-prev]");
  const next = arrows.querySelector("[data-categories-next]");
  const paint = () => {
    const max = track.scrollWidth - track.clientWidth;
    arrows.hidden = max <= 1;
    prev.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= max - 1;
  };
  const step = (direction) => track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: reduceMotion.matches ? "auto" : "smooth" });
  prev.addEventListener("click", () => step(-1));
  next.addEventListener("click", () => step(1));
  track.addEventListener("scroll", paint, { passive: true });
  addEventListener("resize", paint);
  paint();
}

// ---------- Aparición al hacer scroll ----------
const revealed = [...document.querySelectorAll("[data-reveal]")];
if (revealed.length && "IntersectionObserver" in window && !reduceMotion.matches) {
  document.documentElement.classList.add("reveal-ready");
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add("is-visible");
      observer.unobserve(entry.target);
    }
  }, { rootMargin: "0px 0px -10% 0px" });
  revealed.forEach((section) => observer.observe(section));
  // Con el teclado se puede llegar a una sección sin desplazarse: al enfocarla, aparece.
  document.addEventListener("focusin", (event) => event.target.closest?.("[data-reveal]")?.classList.add("is-visible"));
}
