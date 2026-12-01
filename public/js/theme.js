// Tema elegido con el botón: se aplica antes de que la página se pinte, así no parpadea.
// Va como script normal (no módulo, sin defer) en el <head>. Sin elección guardada, la hoja de
// estilos sigue la preferencia del sistema. Si el navegador no deja leer localStorage, también.
try {
  const saved = localStorage.getItem("tienda-tema");
  if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved;
} catch {}
