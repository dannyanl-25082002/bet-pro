/**
 * Limitador de intentos en memoria (una instancia del servidor).
 * Si algún día se ejecutan varias instancias, habrá que moverlo a Redis o a la base de datos.
 */
export function createRateLimiter(now: () => number = () => Date.now()) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  function sweep() {
    const current = now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= current) buckets.delete(key);
    }
  }

  return {
    /** Registra un intento. `limited` es true cuando se supera `max` dentro de la ventana. */
    hit(key: string, max: number, windowMs: number): { limited: boolean; retryAfterSec: number } {
      const current = now();
      if (buckets.size > 10_000) sweep(); // evita que el mapa crezca sin límite
      const bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= current) {
        buckets.set(key, { count: 1, resetAt: current + windowMs });
        return { limited: false, retryAfterSec: 0 };
      }
      bucket.count += 1;
      return { limited: bucket.count > max, retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - current) / 1000)) };
    },
    reset(key: string) {
      buckets.delete(key);
    },
    sweep,
    size: () => buckets.size,
  };
}
