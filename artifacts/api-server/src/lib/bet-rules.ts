/** Reglas de apuestas sin dependencias de base de datos (probadas con node:test). */

export interface BettingSettings {
  minStake: number;
  maxStake: number;
  maxPayout: number;
  acceptOddsChanges: boolean;
  /** Ganancia potencial máxima acumulada de las apuestas pendientes de un mismo evento. 0 = sin límite. */
  maxEventExposure: number;
}

export const DEFAULT_BETTING_SETTINGS: BettingSettings = {
  minStake: 1,
  maxStake: 10_000,
  maxPayout: 100_000,
  acceptOddsChanges: true,
  maxEventExposure: 0,
};

/** Lee los ajustes guardados; un JSON roto o con valores raros nunca debe tumbar las apuestas. */
export function parseBettingSettings(raw: string | null | undefined): BettingSettings {
  if (!raw) return { ...DEFAULT_BETTING_SETTINGS };
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return { ...DEFAULT_BETTING_SETTINGS };
  }
  const num = (value: unknown, fallback: number) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : fallback);
  return {
    minStake: num(parsed.minStake, DEFAULT_BETTING_SETTINGS.minStake),
    maxStake: num(parsed.maxStake, DEFAULT_BETTING_SETTINGS.maxStake),
    maxPayout: num(parsed.maxPayout, DEFAULT_BETTING_SETTINGS.maxPayout),
    acceptOddsChanges: typeof parsed.acceptOddsChanges === "boolean" ? parsed.acceptOddsChanges : DEFAULT_BETTING_SETTINGS.acceptOddsChanges,
    maxEventExposure: Math.max(0, num(parsed.maxEventExposure, 0)),
  };
}

/** Monto de apuesta: número positivo con como máximo 2 decimales. Devuelve null si no es válido. */
export function parseStake(value: unknown): number | null {
  const amount = typeof value === "number" ? value : typeof value === "string" && /^\d+(\.\d{1,2})?$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) return null;
  return Math.round(amount * 100) / 100;
}

export interface OddsChange {
  oddsId: number;
  previous: number;
  current: number;
}

/** Compara la cuota que vio el usuario con la vigente. Sin cuota esperada (clientes antiguos) no hay comparación. */
export function detectOddsChanges(
  selections: Array<{ oddsId: number; expected: unknown }>,
  current: Map<number, number>,
): OddsChange[] {
  const changes: OddsChange[] = [];
  for (const { oddsId, expected } of selections) {
    const previous = typeof expected === "number" ? expected : typeof expected === "string" && expected.trim() !== "" ? Number(expected) : Number.NaN;
    const now = current.get(oddsId);
    if (!Number.isFinite(previous) || now === undefined) continue;
    if (Math.abs(previous - now) >= 0.005) changes.push({ oddsId, previous, current: now });
  }
  return changes;
}

/** ¿Aceptar esta apuesta superaría la exposición máxima del evento? Un máximo ≤ 0 significa "sin límite". */
export function exceedsExposure(currentExposure: number, newPotentialWin: number, maxExposure: number): boolean {
  if (!(maxExposure > 0)) return false;
  return currentExposure + newPotentialWin > maxExposure + 1e-9;
}
