export function calculateCashoutOffer(potentialWin: number, currentOdds: number[], marginBps: number): number {
  if (!Number.isFinite(potentialWin) || potentialWin <= 0 || currentOdds.length === 0) return 0;
  if (!Number.isFinite(marginBps) || marginBps < 0 || marginBps > 3000) return 0;
  const combinedOdds = currentOdds.reduce((product, odds) => product * odds, 1);
  if (currentOdds.some(odds => !Number.isFinite(odds) || odds <= 1) || !Number.isFinite(combinedOdds) || combinedOdds <= 0) return 0;
  const raw = (potentialWin / combinedOdds) * (1 - marginBps / 10_000);
  return Math.min(potentialWin, Math.max(0, Math.round((raw + Number.EPSILON) * 100) / 100));
}
