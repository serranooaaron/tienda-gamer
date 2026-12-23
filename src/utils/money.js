// Montos en pesos. Los precios admiten centavos: en lo que el comprador transfiere y en lo que
// ventas busca en la cuenta se muestran siempre que existan, para que nadie redondee.
const whole = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", maximumFractionDigits: 0 });
const withCents = new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS", minimumFractionDigits: 2, maximumFractionDigits: 2 });

// "$ 20.000" o "$ 20.000,50": con centavos solo si el monto los tiene.
export const exactMoney = (value) => {
  const amount = Math.round((Number(value) || 0) * 100) / 100;
  return Number.isInteger(amount) ? whole.format(amount) : withCents.format(amount);
};
