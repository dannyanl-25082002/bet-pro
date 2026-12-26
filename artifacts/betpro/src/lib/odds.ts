/**
 * Misma regla que el servidor (api-server/src/lib/money.ts): cuotas de 2 decimales, cuota total redondeada
 * a 2 decimales (mitad hacia arriba) y ganancia redondeada a centavos. Así el cupón muestra lo que se pagará.
 */
const toCents = (value: number | string): bigint => BigInt(Math.round(Number(value) * 100));

export function combineOdds(odds: Array<number | string>): number {
  if (odds.length === 0) return 0;
  const legs = odds.map(toCents);
  const numerator = legs.reduce((product, leg) => product * leg, 1n);
  const denominator = 100n ** BigInt(legs.length - 1);
  return Number((2n * numerator + denominator) / (2n * denominator)) / 100;
}

export function payoutFor(stake: number | string, totalOdds: number | string): number {
  return Number((toCents(stake) * toCents(totalOdds) + 50n) / 100n) / 100;
}
