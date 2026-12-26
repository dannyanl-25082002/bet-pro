import crypto from "node:crypto";
import { resolveSecret } from "./security";

const NODE_ENV = process.env.NODE_ENV;
// Clave con separación de dominio. En producción se apoya en un secreto fuerte obligatorio
// y puede aislarse explícitamente con RATE_LIMIT_HMAC_SECRET.
const RATE_LIMIT_ROOT_SECRET = resolveSecret(
  "RATE_LIMIT_HMAC_SECRET",
  process.env.RATE_LIMIT_HMAC_SECRET || process.env.SESSION_SECRET || process.env.JWT_SECRET,
  "betpro-dev-only-rate-limit-secret",
  NODE_ENV,
);
const RATE_LIMIT_HMAC_KEY = crypto.createHmac("sha256", RATE_LIMIT_ROOT_SECRET)
  .update("betpro:shared-rate-limit:v1", "utf8")
  .digest();

export function hashRateLimitKey(key: string): string {
  return crypto.createHmac("sha256", RATE_LIMIT_HMAC_KEY).update(key, "utf8").digest("hex");
}
