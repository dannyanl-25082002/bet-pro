import crypto from "node:crypto";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

/** Limitador de ventana fija compartido por todas las instancias mediante PostgreSQL. */
export function createRateLimiter() {
  let operations = 0;
  async function sweepExpired() {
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
      if (!Number.isSafeInteger(max) || max < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) throw new Error("Configuración de rate limit inválida");
      const keyHash = crypto.createHash("sha256").update(key).digest("hex");
      const result = await db.execute(sql`
        INSERT INTO rate_limit_buckets (key_hash, hit_count, reset_at)
        VALUES (${keyHash}, 1, now() + (${windowMs} * interval '1 millisecond'))
        ON CONFLICT (key_hash) DO UPDATE SET
          hit_count = CASE WHEN rate_limit_buckets.reset_at <= now() THEN 1 ELSE rate_limit_buckets.hit_count + 1 END,
          reset_at = CASE WHEN rate_limit_buckets.reset_at <= now() THEN EXCLUDED.reset_at ELSE rate_limit_buckets.reset_at END
        RETURNING hit_count, reset_at
      `);
      const row = result.rows[0] as { hit_count: number; reset_at: Date | string } | undefined;
      if (!row) throw new Error("PostgreSQL no devolvió el contador del limitador");
      const resetAt = row.reset_at instanceof Date ? row.reset_at.getTime() : new Date(row.reset_at).getTime();
      if (++operations % 100 === 0) void sweepExpired().catch(() => undefined);
      return { limited: Number(row.hit_count) > max, retryAfterSec: Math.max(1, Math.ceil((resetAt - Date.now()) / 1000)) };
    },
    async reset(key: string): Promise<void> {
      const keyHash = crypto.createHash("sha256").update(key).digest("hex");
      await db.execute(sql`DELETE FROM rate_limit_buckets WHERE key_hash = ${keyHash}`);
    },
  };
}
