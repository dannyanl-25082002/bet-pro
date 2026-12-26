import { createHash } from "node:crypto";

export function fingerprintFinancialRequest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function parseIdempotencyKey(value: string | undefined): string | null {
  const key = value?.trim();
  return key && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(key) ? key : null;
}

export const IDEMPOTENCY_KEY_REQUIRED = "Se requiere un encabezado Idempotency-Key UUID v4";
export const IDEMPOTENCY_KEY_REUSED = "La clave de idempotencia ya fue utilizada para otra solicitud";
