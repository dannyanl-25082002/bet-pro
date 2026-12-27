export function calculateCashoutOffer(
  potentialWin: number,
  originalOdds: number[],
  settledWinningOdds: number[],
  currentPendingOdds: number[],
  marginBps: number,
): number {
  if (!Number.isFinite(potentialWin) || potentialWin <= 0 || originalOdds.length === 0 || currentPendingOdds.length === 0) return 0;
  if (!Number.isFinite(marginBps) || marginBps < 0 || marginBps > 3000) return 0;
  const validOdds = (odds: number[]) => odds.every(value => Number.isFinite(value) && value > 1);
  if (!validOdds(originalOdds) || !validOdds(settledWinningOdds) || !validOdds(currentPendingOdds)) return 0;
  const originalCombined = originalOdds.reduce((product, odds) => product * odds, 1);
  const wonCombined = settledWinningOdds.reduce((product, odds) => product * odds, 1);
  const currentCombined = currentPendingOdds.reduce((product, odds) => product * odds, 1);
  if (![originalCombined, wonCombined, currentCombined].every(Number.isFinite) || originalCombined <= 0) return 0;
  // El payout original contiene todas las cuotas. Las selecciones ganadas conservan su cuota,
  // las anuladas aportan factor 1 y solo se actualizan las cuotas de las selecciones pendientes.
  const raw = (potentialWin * wonCombined * currentCombined / originalCombined) * (1 - marginBps / 10_000);
  return Math.min(potentialWin, Math.max(0, Math.round((raw + Number.EPSILON) * 100) / 100));
}
