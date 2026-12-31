// Campos de una dirección, iguales en el checkout y en "Mi perfil": mensajes propios para lo
// que valida el navegador y errores junto a cada campo.
export const ADDRESS_FIELDS = ["name", "phone", "street", "number", "floor", "city", "province", "postalCode", "notes"];

export const ADDRESS_MESSAGES = {
  name: "Escribí el nombre de quien recibe",
  phone: "Escribí un teléfono con código de área",
  province: "Elegí la provincia",
  city: "Escribí la localidad",
  postalCode: "El código postal tiene 4 números (o el formato B1234ABC)",
  street: "Escribí la calle",
  number: "Escribí la altura",
};

export const fieldErrors = (form) => {
  const box = (name) => form.querySelector(`[data-error-for="${name}"]`);
  return {
    has: (name) => Boolean(box(name)),
    clear: (name) => {
      const field = form.elements[name];
      if (!(field instanceof RadioNodeList)) field?.removeAttribute("aria-invalid");
      const out = box(name);
      if (out) { out.hidden = true; out.textContent = ""; }
    },
    show: (name, message) => {
      const field = form.elements[name];
      const isGroup = field instanceof RadioNodeList;
      const out = box(name);
      if (out) { out.textContent = message; out.hidden = false; }
      const target = isGroup ? field[0] : field;
      if (!isGroup) target?.setAttribute("aria-invalid", "true");
      target?.focus();
    },
  };
};
