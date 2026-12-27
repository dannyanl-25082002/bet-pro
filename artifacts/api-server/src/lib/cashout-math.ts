export function calculateCashoutOffer(
  potentialWin: number,
  currentPendingOdds: number[],
  voidedOriginalOdds: number[],
  marginBps: number,
): number {
  if (!Number.isFinite(potentialWin) || potentialWin <= 0 || currentPendingOdds.length === 0) return 0;
  if (!Number.isFinite(marginBps) || marginBps < 0 || marginBps > 3000) return 0;
  const allOdds = [...currentPendingOdds, ...voidedOriginalOdds];
  if (allOdds.some(value => !Number.isFinite(value) || value <= 1)) return 0;
  const denominator = allOdds.reduce((product, odds) => product * odds, 1);
  if (!Number.isFinite(denominator) || denominator <= 0) return 0;
  // potentialWin conserva las cuotas originales. Las cuotas pendientes actuales actualizan
  // la probabilidad implícita; las selecciones anuladas se neutralizan dividiendo su cuota original.
  const raw = (potentialWin / denominator) * (1 - marginBps / 10_000);
  return Math.min(potentialWin, Math.max(0, Math.round((raw + Number.EPSILON) * 100) / 100));
}
