// Nombre legible del medio de pago que informa Mercado Pago (payment_method_id).
// Lo usan el panel de ventas y el email de compra confirmada.
const METHOD_LABELS = {
  master: "Mastercard", visa: "Visa", amex: "American Express", naranja: "Naranja", cabal: "Cabal",
  maestro: "Maestro", debmaster: "Mastercard débito", debvisa: "Visa débito", debcabal: "Cabal débito",
  transferencia: "Transferencia",
  account_money: "Dinero en cuenta", consumer_credits: "Mercado Crédito", rapipago: "Rapipago", pagofacil: "Pago Fácil",
};

export const methodLabel = (method) => (method ? METHOD_LABELS[method] ?? method : null);
