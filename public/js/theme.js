// Preferencias que cambian cómo se ve la página, aplicadas antes de que se pinte (así no parpadea):
// - el tema elegido con el botón (sin elección, la hoja de estilos sigue al sistema);
// - la vista del catálogo en grilla o en lista.
// Va como script normal (no módulo, sin defer) en el <head>. Si el navegador no deja leer
// localStorage, quedan los valores por defecto.
try {
  const saved = localStorage.getItem("tienda-tema");
  if (saved === "light" || saved === "dark") document.documentElement.dataset.theme = saved;
  if (localStorage.getItem("tienda-vista") === "list") document.documentElement.dataset.view = "list";
} catch {}
