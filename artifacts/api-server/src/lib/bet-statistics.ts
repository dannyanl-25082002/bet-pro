export function calculateWinRate(won: number, lost: number): number {
  if (!Number.isFinite(won) || !Number.isFinite(lost) || won < 0 || lost < 0) return 0;
  const decided = won + lost;
  return decided > 0 ? Number(((won / decided) * 100).toFixed(2)) : 0;
}
