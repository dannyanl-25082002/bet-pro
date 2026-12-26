/**
 * Validación y normalización de la solicitud de depósito (sin dependencias de base de datos).
 * Las referencias se guardan en MAYÚSCULAS y los hashes en minúsculas para que la detección
 * de duplicados no dependa de cómo los escriba el usuario.
 */
export const DEPOSIT_METHODS = ["transfermovil", "enzona", "saldo_movil", "crypto"] as const;
export type DepositMethod = (typeof DEPOSIT_METHODS)[number];

export const MAX_PROOF_CHARS = 1_000_000; // tamaño máximo del data URL (≈ 750 KB de imagen)
const PROOF_PATTERN = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
export const PHONE_PATTERN = /^[+\d][\d\s-]{5,19}$/;

export interface DepositLimits {
  min: number;
  max: number;
}

export interface ValidDeposit {
  amount: number;
  method: DepositMethod;
  fromPhone: string | null;
  reference: string | null;
  txHash: string | null;
  proofImageUrl: string;
  notes: string | null;
}

export type DepositParseResult = { ok: true; value: ValidDeposit } | { ok: false; error: string };

export type TextResult = { ok: true; value: string | null } | { ok: false };

export function cleanText(value: unknown, max: number): TextResult {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") return { ok: false };
  const trimmed = value.trim();
  if (trimmed.length > max) return { ok: false };
  return { ok: true, value: trimmed === "" ? null : trimmed };
}

export function parseAmount(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim())) return Number(value.trim());
  return Number.NaN;
}

export function parseDepositInput(body: unknown, limits: DepositLimits): DepositParseResult {
  const input = (body ?? {}) as Record<string, unknown>;

  if (typeof input.method !== "string" || !(DEPOSIT_METHODS as readonly string[]).includes(input.method)) {
    return { ok: false, error: "Método de pago no válido" };
  }
  const method = input.method as DepositMethod;

  const amount = parseAmount(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "El monto debe ser un número mayor que cero" };
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return { ok: false, error: "El monto admite como máximo 2 decimales" };
  if (amount < limits.min) return { ok: false, error: `El depósito mínimo es ${limits.min}` };
  if (amount > limits.max) return { ok: false, error: `El depósito máximo es ${limits.max}` };

  const phone = cleanText(input.fromPhone, 20);
  const reference = cleanText(input.reference, 100);
  const txHash = cleanText(input.txHash, 200);
  const notes = cleanText(input.notes, 500);
  if (!phone.ok || !reference.ok || !txHash.ok || !notes.ok) return { ok: false, error: "Alguno de los campos de texto no es válido o es demasiado largo" };

  let fromPhone: string | null = null;
  let referenceValue: string | null = null;
  let txHashValue: string | null = null;
  if (method === "crypto") {
    if (!txHash.value) return { ok: false, error: "Hash de transacción requerido para pagos con criptomoneda" };
    txHashValue = txHash.value.toLowerCase();
  } else {
    if (!phone.value || !reference.value) return { ok: false, error: "Teléfono y referencia son requeridos" };
    if (!PHONE_PATTERN.test(phone.value)) return { ok: false, error: "El teléfono no es válido" };
    fromPhone = phone.value;
    referenceValue = reference.value.toUpperCase();
  }

  if (typeof input.proofImageUrl !== "string" || input.proofImageUrl.length === 0) return { ok: false, error: "El comprobante de pago es requerido" };
  if (input.proofImageUrl.length > MAX_PROOF_CHARS) return { ok: false, error: "La imagen del comprobante es demasiado grande" };
  if (!PROOF_PATTERN.test(input.proofImageUrl)) return { ok: false, error: "El comprobante debe ser una imagen JPG, PNG o WebP" };

  return {
    ok: true,
    value: {
      amount: Math.round(amount * 100) / 100,
      method,
      fromPhone,
      reference: referenceValue,
      txHash: txHashValue,
      proofImageUrl: input.proofImageUrl,
      notes: notes.value,
    },
  };
}
