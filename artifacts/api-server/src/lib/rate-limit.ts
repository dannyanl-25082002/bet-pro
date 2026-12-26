import crypto from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { resolveSecret } from "./security";
import { logger } from "./logger";

const NODE_ENV = process.env.NODE_ENV;
// Derivación con separación de dominio: reutiliza el secreto fuerte ya obligatorio en producción,
// pero nunca almacena ni compara hashes SHA-256 simples de IP/cuentas.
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

/** Limitador de ventana fija compartido por todas las instancias mediante PostgreSQL. */
export function createRateLimiter() {
  let operations = 0;
  async function sweepExpired(): Promise<void> {
    await db.execute(sql`
      WITH expired AS (
        SELECT key_hash FROM rate_limit_buckets WHERE reset_at <= now()
        ORDER BY reset_at LIMIT 500
      )
      DELETE FROM rate_limit_buckets AS buckets USING expired
      WHERE buckets.key_hash = expired.key_hash
    `);
  }

  return {
    async hit(key: string, max: number, windowMs: number): Promise<{ limited: boolean; retryAfterSec: number }> {
      if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
        throw new Error("Configuración de rate limit inválida");
      }
      const keyHash = hashRateLimitKey(key);
      const result = await db.execute(sql`
        INSERT INTO rate_limit_buckets (key_hash, hit_count, reset_at)
        VALUES (${keyHash}, 1, now() + (${windowMs} * interval '1 millisecond'))
        ON CONFLICT (key_hash) DO UPDATE SET
          hit_count = CASE WHEN rate_limit_buckets.reset_at <= now() THEN 1 ELSE rate_limit_buckets.hit_count + 1 END,
          reset_at = CASE WHEN rate_limit_buckets.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_buckets.reset_at END
        RETURNING hit_count,
          GREATEST(1, CEIL(EXTRACT(EPOCH FROM (reset_at - now()))))::integer AS retry_after_sec
      `);
      const row = result.rows[0] as { hit_count: number; retry_after_sec: number | string } | undefined;
      if (!row) throw new Error("PostgreSQL no devolvió el contador del limitador");

      if (++operations % 100 === 0) {
        // La limpieza es best-effort, pero sus fallos quedan observables en logs.
        void sweepExpired().catch(err => logger.warn({ err }, "No se pudo limpiar la tabla rate_limit_buckets"));
      }
      return {
        limited: Number(row.hit_count) > max,
        retryAfterSec: Math.max(1, Number(row.retry_after_sec)),
      };
    },

    async reset(key: string): Promise<void> {
      await db.execute(sql`DELETE FROM rate_limit_buckets WHERE key_hash = ${hashRateLimitKey(key)}`);
    },
  };
}
