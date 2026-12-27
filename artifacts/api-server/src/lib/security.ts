/**
 * Utilidades de seguridad sin dependencias externas (se pueden probar sin base de datos).
 */

/** La API solo entrega JSON; no debe ser un origen de scripts, documentos ni contenido embebible. */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

/**
 * Devuelve el secreto configurado. En producción es obligatorio y debe tener al menos 32 caracteres:
 * si falta, el servidor no arranca en vez de firmar tokens con un valor por defecto conocido.
 * Fuera de producción se permite un valor de desarrollo.
 */
export function resolveSecret(name: string, value: string | undefined, devFallback: string, nodeEnv: string | undefined): string {
  if (nodeEnv === "production") {
    if (!value || value.length < 32) {
      throw new Error(`La variable de entorno ${name} es obligatoria en producción y debe tener al menos 32 caracteres.`);
    }
    return value;
  }
  return value || devFallback;
}

export interface AccessPayload {
  userId: number;
  role: string;
  sessionId: string;
}

/**
 * Un token de acceso válido lleva userId y role, y NO lleva `purpose`.
 * Los tokens temporales de 2FA se firman con el mismo secreto y llevan `purpose: "2fa"`:
 * sin esta comprobación servirían como token de sesión y saltarían el segundo factor.
 */
export function isAccessPayload(payload: unknown): payload is AccessPayload {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return Number.isSafeInteger(candidate.userId) && Number(candidate.userId) > 0 &&
    (candidate.role === "user" || candidate.role === "admin") &&
    typeof candidate.sessionId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate.sessionId) &&
    candidate.purpose === undefined;
}

/** Los refresh tokens solo pueden representar una sesión de usuario, nunca tokens de otro propósito. */
export function isRefreshPayload(payload: unknown): payload is { userId: number; sessionId: string; tokenId: string } {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return Number.isSafeInteger(candidate.userId) && Number(candidate.userId) > 0 &&
    typeof candidate.sessionId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate.sessionId) &&
    typeof candidate.tokenId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(candidate.tokenId) &&
    candidate.purpose === undefined && candidate.role === undefined;
}

/** Los tokens temporales de segundo factor deben ser explícitamente de administrador y de propósito 2FA. */
export function isTwoFactorPayload(payload: unknown): payload is { userId: number; role: "admin"; purpose: "2fa" } {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return Number.isSafeInteger(candidate.userId) && Number(candidate.userId) > 0 &&
    candidate.role === "admin" && candidate.purpose === "2fa";
}

/**
 * Un token (access o refresh) queda revocado si se emitió antes de `tokensValidAfter`
 * (cambio o restablecimiento de contraseña). Se compara en segundos porque `iat` no tiene milisegundos.
 */
export function isTokenRevoked(iat: number | undefined, validAfter: Date | null | undefined): boolean {
  if (!validAfter) return false;
  if (typeof iat !== "number") return true;
  return iat < Math.floor(validAfter.getTime() / 1000);
}

/**
 * Los endpoints que crean o renuevan cookies solo aceptan orígenes explícitamente permitidos.
 * En producción, la ausencia de Origin se rechaza: los navegadores lo envían en POST.
 */
export function isTrustedRequestOrigin(
  origin: string | undefined,
  nodeEnv: string | undefined,
  configuredOrigins: string[],
): boolean {
  if (nodeEnv !== "production") return true;
  if (!origin) return false;
  const normalizedOrigin = parseAllowedOrigins(origin)[0];
  if (!normalizedOrigin || normalizedOrigin !== origin) return false;
  return configuredOrigins.includes(normalizedOrigin);
}

/** Orígenes permitidos para CORS a partir de una lista separada por comas. */
export function parseAllowedOrigins(value: string | undefined): string[] {
  const origins = new Set<string>();
  for (const candidate of (value ?? "").split(",")) {
    const value = candidate.trim();
    if (!value) continue;
    try {
      const parsed = new URL(value);
      if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") ||
          parsed.username || parsed.password || parsed.pathname !== "/" ||
          parsed.search || parsed.hash) continue;
      origins.add(parsed.origin);
    } catch {
      // Una entrada mal formada nunca debe ampliar la política CORS.
    }
  }
  return [...origins];
}
