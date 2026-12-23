import mongoose from "mongoose";

// Un producto guardado en favoritos. Además de quién y qué, guarda lo que la persona ya sabe
// del producto, para avisarle solo de novedades: el precio y si se podía comprar cuando lo
// guardó o cuando le avisamos por última vez.
const favoriteSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
  // Avisos por email de esta favorita (baja de precio o vuelta del stock).
  notify: { type: Boolean, default: true },
  // Precio al guardarlo: no cambia, es contra lo que "Mis favoritos" muestra cuánto bajó.
  savedPrice: { type: Number, required: true, min: 0 },
  // Precio y disponibilidad de referencia para los avisos: se actualizan al avisar.
  seenPrice: { type: Number, required: true, min: 0 },
  seenAvailable: { type: Boolean, required: true },
}, { timestamps: true });

// Un producto una sola vez por persona, y "Mis favoritos" del más nuevo al más viejo.
favoriteSchema.index({ user: 1, product: 1 }, { unique: true });
favoriteSchema.index({ user: 1, createdAt: -1 });
// Al borrar un producto se borran sus favoritos.
favoriteSchema.index({ product: 1 });
// El barrido de avisos recorre solo las que tienen los avisos prendidos.
favoriteSchema.index({ notify: 1 }, { partialFilterExpression: { notify: true } });

const Favorite = mongoose.model("Favorite", favoriteSchema);

export default Favorite;
