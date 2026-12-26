/**
 * Cálculo exacto de cuotas y pagos en centavos (BigInt), sin errores de punto flotante.
 * Regla: las cuotas tienen 2 decimales; la cuota total de una combinada es el producto de sus selecciones
 * redondeado a 2 decimales (mitad hacia arriba); el pago es monto × cuota total redondeado a centavos.
 * Así lo que se muestra, lo que se guarda y lo que se paga siempre coincide.
 */
const toCents = (value: number | string): bigint => BigInt(Math.round(Number(value) * 100));

/** Cuota total (2 decimales) de una o varias selecciones. */
export function combineOdds(odds: Array<number | string>): number {
  if (odds.length === 0) return 0;
  const legs = odds.map(toCents);
  const numerator = legs.reduce((product, leg) => product * leg, 1n);
  const denominator = 100n ** BigInt(legs.length - 1);
  const rounded = (2n * numerator + denominator) / (2n * denominator); // mitad hacia arriba
  return Number(rounded) / 100;
}

/** Pago bruto (monto × cuota total) en dinero con 2 decimales. */
export function payoutFor(stake: number | string, totalOdds: number | string): number {
  const cents = (toCents(stake) * toCents(totalOdds) + 50n) / 100n; // mitad hacia arriba
  return Number(cents) / 100;
}
