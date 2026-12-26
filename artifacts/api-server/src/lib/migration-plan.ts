/**
 * Decide qué hacer con las migraciones según el estado de la base de datos (lógica pura y probada).
 *
 * - "migrate": base nueva o ya gestionada con migraciones: aplicar las pendientes.
 * - "baseline": la base ya tiene el esquema de las migraciones iniciales (creada con `drizzle-kit push`)
 *   pero no tiene historial: se marcan como aplicadas y solo se ejecutan las nuevas.
 * - "outdated": la base existe pero con un esquema anterior incompleto (por ejemplo, un database_init.sql viejo):
 *   no se toca nada y se avisa, porque aplicar migraciones encima podría dañarla.
 */
export interface DbState {
  appliedMigrations: number;
  hasUsersTable: boolean;
  hasTwoFactorTable: boolean;
  hasFavoritesTable: boolean;
  hasSupportTable: boolean;
  hasPaymentBalancesTable: boolean;
}

export type MigrationAction = "migrate" | "baseline" | "outdated";

export function planMigrations(state: DbState): MigrationAction {
  if (state.appliedMigrations > 0) return "migrate";
  if (!state.hasUsersTable) return "migrate";
  const hasInitialSchema = state.hasTwoFactorTable && state.hasFavoritesTable && state.hasSupportTable && state.hasPaymentBalancesTable;
  return hasInitialSchema ? "baseline" : "outdated";
}

/** Migraciones que forman el esquema inicial y se dan por aplicadas en el modo "baseline". */
export const BASELINE_TAGS = ["0000_fast_spectrum", "0001_fixed_domino"];
