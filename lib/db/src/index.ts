import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  // Para conexiones externas (fuera de la red interna de Render) define DATABASE_SSL=true.
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});
// Sin este manejador, un error en una conexión inactiva (por ejemplo, reinicio de la base) tumba el proceso.
pool.on("error", (err) => {
  console.error("Error inesperado en una conexión inactiva de Postgres:", err);
});
export const db = drizzle(pool, { schema });

export * from "./schema";
