export function calculateCashoutOffer(
  potentialWin: number,
  originalOdds: number[],
  currentPendingOdds: number[],
  marginBps: number,
): number {
  if (!Number.isFinite(potentialWin) || potentialWin <= 0 || originalOdds.length === 0 || currentPendingOdds.length === 0) return 0;
  if (!Number.isFinite(marginBps) || marginBps < 0 || marginBps > 3000) return 0;
  const validOdds = (odds: number[]) => odds.every(value => Number.isFinite(value) && value > 1);
  if (!validOdds(originalOdds) || !validOdds(currentPendingOdds)) return 0;
  const originalCombined = originalOdds.reduce((product, odds) => product * odds, 1);
  const currentCombined = currentPendingOdds.reduce((product, odds) => product * odds, 1);
  if (!Number.isFinite(originalCombined) || !Number.isFinite(currentCombined) || originalCombined <= 0) return 0;
  // potentialWin incluye todas las selecciones originales. Solo se sustituye la cuota de las
  // selecciones aún pendientes; las ya ganadas conservan su cuota y las anuladas son neutras.
  const raw = (potentialWin * currentCombined / originalCombined) * (1 - marginBps / 10_000);
  return Math.min(potentialWin, Math.max(0, Math.round((raw + Number.EPSILON) * 100) / 100));
}
