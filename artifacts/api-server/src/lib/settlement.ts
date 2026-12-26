/**
 * Liquidación de selecciones a partir del marcador final.
 *
 * - "won" / "lost": resultado claro.
 * - "cancelled": selección anulada (push). El stake de esa selección se devuelve
 *   (en combinadas la cuota de esa pierna deja de contar).
 * - "manual": el sistema no puede decidir con seguridad (mercado no soportado,
 *   etiqueta ambigua, línea de cuarto de punto...). La selección se queda
 *   pendiente y un admin debe resolverla a mano. NUNCA se reembolsa en silencio.
 */
export type Resolution = "won" | "lost" | "cancelled";
export type Outcome = Resolution | "manual";

export function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

export function numberFromLabel(label: string): number | null {
  const match = label.replace(",", ".").match(/[-+]?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/** Líneas de cuarto de punto (x.25 / x.75) no se resuelven automáticamente. */
function isQuarterLine(value: number): boolean {
  return Math.abs((value * 2) % 1) > 1e-9;
}

function isAwayChoice(choice: string): boolean {
  return choice.includes("visitante") || choice.includes("away");
}

export function resolveSelection(type: string, label: string, homeScore: number, awayScore: number): Outcome {
  const marketType = normalize(type);
  const choice = normalize(label);
  const result = homeScore === awayScore ? "draw" : homeScore > awayScore ? "home" : "away";
  const total = homeScore + awayScore;

  if (marketType === "winner" || marketType === "1x2" || marketType === "resultado") {
    if (choice.includes("empate") || choice === "x" || choice === "draw") return result === "draw" ? "won" : "lost";
    if (choice.includes("local") || choice.includes("home") || choice === "1") return result === "home" ? "won" : "lost";
    if (isAwayChoice(choice) || choice === "2") return result === "away" ? "won" : "lost";
    return "manual";
  }

  if (marketType === "double_chance" || marketType === "doble_chance" || marketType === "doble oportunidad") {
    if (choice === "1x" || (choice.includes("local") && choice.includes("empate"))) return result === "home" || result === "draw" ? "won" : "lost";
    if (choice === "x2" || (choice.includes("empate") && isAwayChoice(choice))) return result === "draw" || result === "away" ? "won" : "lost";
    if (choice === "12" || (choice.includes("local") && isAwayChoice(choice))) return result !== "draw" ? "won" : "lost";
    return "manual";
  }

  if (marketType === "over_under" || marketType === "over/under" || marketType === "totals") {
    const threshold = numberFromLabel(choice);
    if (threshold === null || isQuarterLine(threshold)) return "manual";
    const isOver = choice.includes("mas de") || choice.includes("over");
    const isUnder = choice.includes("menos de") || choice.includes("under");
    if (isOver === isUnder) return "manual";
    if (total === threshold) return "cancelled"; // push en línea entera
    return isOver ? (total > threshold ? "won" : "lost") : (total < threshold ? "won" : "lost");
  }

  if (marketType === "handicap" || marketType === "asian_handicap") {
    const handicap = numberFromLabel(choice);
    if (handicap === null || isQuarterLine(handicap)) return "manual";
    const away = isAwayChoice(choice);
    const own = (away ? awayScore : homeScore) + handicap;
    const other = away ? homeScore : awayScore;
    if (own === other) return "cancelled"; // push
    return own > other ? "won" : "lost";
  }

  if (marketType === "both_score" || marketType === "both_teams_to_score") {
    const yes = choice === "si" || choice === "yes" || choice.includes("ambos");
    const no = choice === "no";
    if (!yes && !no) return "manual";
    return yes === (homeScore > 0 && awayScore > 0) ? "won" : "lost";
  }

  if (marketType === "exact_score") {
    const match = choice.match(/(\d+)\s*[-:]\s*(\d+)/);
    if (!match) return "manual";
    return Number(match[1]) === homeScore && Number(match[2]) === awayScore ? "won" : "lost";
  }

  return "manual";
}

/** Un evento admite apuestas si está en vivo, o próximo y aún no ha empezado. */
export function isEventBettable(status: string, startTime: Date, now: Date = new Date()): boolean {
  return status === "live" || (status === "upcoming" && startTime.getTime() > now.getTime());
}
