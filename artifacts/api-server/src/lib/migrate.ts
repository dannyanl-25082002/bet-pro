import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { sql } from "drizzle-orm";
import { db, pool } from "@workspace/db";
import { logger } from "./logger";
import { BASELINE_TAGS, planMigrations, type DbState } from "./migration-plan";

const MIGRATIONS_LOCK_ID = 727_274_001;

function findMigrationsFolder(): string {
  const candidates = [
    process.env.MIGRATIONS_DIR,
    path.resolve(process.cwd(), "lib/db/drizzle"),
    path.resolve(process.cwd(), "../../lib/db/drizzle"),
  ].filter((dir): dir is string => Boolean(dir));
  const found = candidates.find(dir => fs.existsSync(path.join(dir, "meta", "_journal.json")));
  if (!found) throw new Error(`No se encontró la carpeta de migraciones. Probé: ${candidates.join(", ")}. Define MIGRATIONS_DIR.`);
  return found;
}

async function readState(): Promise<DbState> {
  const exists = async (table: string) => {
    const result = await db.execute(sql`SELECT to_regclass(${`public.${table}`}) AS name`);
    return (result.rows[0] as { name: string | null }).name !== null;
  };
  let appliedMigrations = 0;
  const history = await db.execute(sql`SELECT to_regclass('drizzle.__drizzle_migrations') AS name`);
  if ((history.rows[0] as { name: string | null }).name !== null) {
    const count = await db.execute(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
    appliedMigrations = (count.rows[0] as { n: number }).n;
  }
  return {
    appliedMigrations,
    hasUsersTable: await exists("users"),
    hasTwoFactorTable: await exists("user_two_factor"),
    hasFavoritesTable: await exists("favorites"),
    hasSupportTable: await exists("support_tickets"),
    hasPaymentBalancesTable: await exists("user_payment_balances"),
  };
}

/** Marca las migraciones iniciales como aplicadas sin ejecutarlas (misma estructura que usa drizzle). */
async function applyBaseline(folder: string) {
  const journal = JSON.parse(fs.readFileSync(path.join(folder, "meta", "_journal.json"), "utf8")) as {
    entries: Array<{ tag: string; when: number }>;
  };
  await db.execute(sql`CREATE SCHEMA IF NOT EXISTS drizzle`);
  await db.execute(sql`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
  for (const tag of BASELINE_TAGS) {
    const entry = journal.entries.find(item => item.tag === tag);
    if (!entry) throw new Error(`La migración ${tag} no aparece en el journal`);
    const query = fs.readFileSync(path.join(folder, `${tag}.sql`), "utf8");
    const hash = crypto.createHash("sha256").update(query).digest("hex");
    await db.execute(sql`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${hash}, ${entry.when})`);
  }
}

/**
 * Aplica las migraciones pendientes antes de que el servidor empiece a atender peticiones.
 * Usa un bloqueo de Postgres para que dos instancias no migren a la vez.
 */
export async function runMigrations(): Promise<void> {
  const folder = findMigrationsFolder();
  const lockClient = await pool.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATIONS_LOCK_ID]);
    const action = planMigrations(await readState());
    if (action === "outdated") {
      throw new Error(
        "La base de datos tiene un esquema antiguo e incompleto (sin historial de migraciones). " +
          "Respáldala y recréala con las migraciones, o ejecuta `pnpm --filter @workspace/db run push` para igualarla al esquema actual. " +
          "Para arrancar sin migrar define RUN_MIGRATIONS=false.",
      );
    }
    if (action === "baseline") {
      logger.warn("Base existente sin historial: se marcan como aplicadas las migraciones iniciales");
      await applyBaseline(folder);
    }
    await migrate(db, { migrationsFolder: folder });
    logger.info({ action }, "Migraciones al día");
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock($1)", [MIGRATIONS_LOCK_ID]).catch(() => undefined);
    lockClient.release();
  }
}
