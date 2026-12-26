/** Validación de datos de cuenta (registro, contraseñas) sin dependencias de base de datos. */

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]{3,30}$/;
const PHONE_PATTERN = /^[+\d][\d\s-]{5,19}$/;

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && EMAIL_PATTERN.test(email) ? email : null;
}

/** bcrypt solo usa los primeros 72 bytes, por eso se limita la longitud. */
export function validatePassword(value: unknown): string | null {
  if (typeof value !== "string") return "La contraseña es obligatoria";
  if (value.length < 8) return "La contraseña debe tener al menos 8 caracteres";
  if (Buffer.byteLength(value, "utf8") > 72) return "La contraseña es demasiado larga (máximo 72 caracteres)";
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return "La contraseña debe incluir al menos una letra y un número";
  return null;
}

export interface ValidRegistration {
  name: string;
  username: string;
  email: string;
  phone: string;
  password: string;
}

export type RegistrationResult = { ok: true; value: ValidRegistration } | { ok: false; error: string };

export function parseRegistration(body: unknown): RegistrationResult {
  const input = (body ?? {}) as Record<string, unknown>;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const username = typeof input.username === "string" ? input.username.trim() : "";
  const phone = typeof input.phone === "string" ? input.phone.trim() : "";
  if (name.length < 2 || name.length > 80) return { ok: false, error: "El nombre debe tener entre 2 y 80 caracteres" };
  if (!USERNAME_PATTERN.test(username)) return { ok: false, error: "El usuario debe tener entre 3 y 30 caracteres (letras, números, punto, guion o guion bajo)" };
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, error: "El email no es válido" };
  if (!PHONE_PATTERN.test(phone)) return { ok: false, error: "El teléfono no es válido" };
  const passwordError = validatePassword(input.password);
  if (passwordError) return { ok: false, error: passwordError };
  if (input.acceptTerms !== true) return { ok: false, error: "Debes confirmar que eres mayor de 18 años y aceptar los términos y la política de privacidad" };
  return { ok: true, value: { name, username, email, phone, password: input.password as string } };
}
