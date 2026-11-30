import mongoose from "mongoose";

// Links de "confirma tu email". Como en la recuperación de contraseña, se guarda el hash del
// token y nunca el token, y MongoDB borra solos los vencidos.
const emailVerificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  tokenHash: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { timestamps: true });

const EmailVerification = mongoose.model("EmailVerification", emailVerificationSchema);

export default EmailVerification;
