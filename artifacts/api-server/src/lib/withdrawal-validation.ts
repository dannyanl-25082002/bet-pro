import { cleanText, parseAmount, PHONE_PATTERN, DEPOSIT_METHODS, type DepositMethod } from "./deposit-validation";

export type WithdrawalMethod = DepositMethod;

export interface WithdrawalLimits {
  min: number;
  max: number;
}

export interface ValidWithdrawal {
  amount: number;
  method: WithdrawalMethod;
  toPhone: string;
  holderName: string;
  notes: string | null;
}

export type WithdrawalParseResult = { ok: true; value: ValidWithdrawal } | { ok: false; error: string };

export function parseWithdrawalInput(body: unknown, limits: WithdrawalLimits): WithdrawalParseResult {
  const input = (body ?? {}) as Record<string, unknown>;

  if (typeof input.method !== "string" || !(DEPOSIT_METHODS as readonly string[]).includes(input.method)) {
    return { ok: false, error: "Método de retiro no válido" };
  }
  const method = input.method as WithdrawalMethod;

  const amount = parseAmount(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, error: "El monto del retiro debe ser un número mayor que cero" };
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return { ok: false, error: "El monto admite como máximo 2 decimales" };
  if (amount < limits.min) return { ok: false, error: `El retiro mínimo es ${limits.min}` };
  if (amount > limits.max) return { ok: false, error: `El retiro máximo es ${limits.max}` };

  // Para cripto, "toPhone" es la dirección de la billetera y "holderName" la red o el titular.
  const destination = cleanText(input.toPhone, 200);
  const holder = cleanText(input.holderName, 100);
  const notes = cleanText(input.notes, 500);
  if (!destination.ok || !holder.ok || !notes.ok) return { ok: false, error: "Alguno de los campos de texto no es válido o es demasiado largo" };
  if (!destination.value || !holder.value) return { ok: false, error: "Todos los campos son requeridos" };

  if (method === "crypto") {
    if (!/^[A-Za-z0-9:_-]{10,200}$/.test(destination.value)) return { ok: false, error: "La dirección de la billetera no es válida" };
  } else if (!PHONE_PATTERN.test(destination.value)) {
    return { ok: false, error: "El teléfono de destino no es válido" };
  }
  if (holder.value.length < 2) return { ok: false, error: "El nombre del titular es demasiado corto" };

  return { ok: true, value: { amount: Math.round(amount * 100) / 100, method, toPhone: destination.value, holderName: holder.value, notes: notes.value } };
}
