import { normalize, numberFromLabel, resolveSelection, type Outcome } from "./settlement";

export type SettlementStatistics = {
  firstHalfHomeScore?: number;
  firstHalfAwayScore?: number;
  secondHalfHomeScore?: number;
  secondHalfAwayScore?: number;
  homeCorners?: number;
  awayCorners?: number;
  homeCards?: number;
  awayCards?: number;
  homeYellowCards?: number;
  awayYellowCards?: number;
  homeRedCards?: number;
  awayRedCards?: number;
  playerStats?: Array<{ player: string; stat: string; value: number }>;
};

function validNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function totalOutcome(label: string, total: number): Outcome {
  const line = numberFromLabel(label);
  if (line === null || Math.abs(line * 2 % 1) > 1e-9) return "manual";
  const value = normalize(label);
  const over = value.includes("over") || value.includes("mas de");
  const under = value.includes("under") || value.includes("menos de");
  if (over === under) return "manual";
  if (total === line) return "cancelled";
  return over ? (total > line ? "won" : "lost") : (total < line ? "won" : "lost");
}
function sideTotal(label: string, home: number, away: number): Outcome {
  const value = normalize(label);
  if (value.includes("local") || value.includes("home")) return totalOutcome(label, home);
  if (value.includes("visitante") || value.includes("away")) return totalOutcome(label, away);
  return "manual";
}
function playerOutcome(type: string, label: string, stats: SettlementStatistics): Outcome {
  const stat = type.replace(/^player_/, "");
  const match = label.match(/^(.+?)\s*(?:-|:)?\s*(over|under|mas de|menos de)\s*(-?\d+(?:[.,]\d+)?)$/i);
  if (!match || !Array.isArray(stats.playerStats)) return "manual";
  const player = normalize(match[1]);
  const requested = normalize(match[2]).startsWith("over") || normalize(match[2]).startsWith("mas") ? "over" : "under";
  const line = Number(match[3].replace(",", "."));
  if (!Number.isFinite(line) || Math.abs(line * 2 % 1) > 1e-9) return "manual";
  const row = stats.playerStats.find(item => normalize(item.player) === player && normalize(item.stat) === stat);
  if (!row || !validNumber(row.value)) return "manual";
  if (row.value === line) return "cancelled";
  return requested === "over" ? (row.value > line ? "won" : "lost") : (row.value < line ? "won" : "lost");
}

/** Resolves advanced markets only when the administrator supplies verified event statistics.
 * Missing or malformed statistics deliberately return manual instead of guessing.
 */
export function resolveSelectionWithStatistics(
  type: string, label: string, homeScore: number, awayScore: number, stats: SettlementStatistics | null,
): Outcome {
  const market = normalize(type).replace(/[\s-]+/g, "_");
  if (!stats) return resolveSelection(type, label, homeScore, awayScore);

  if (market === "first_half" || market === "first_half_winner" || market === "half_time_result") {
    if (!validNumber(stats.firstHalfHomeScore) || !validNumber(stats.firstHalfAwayScore)) return "manual";
    if (/over|under|mas de|menos de/i.test(label)) return totalOutcome(label, stats.firstHalfHomeScore + stats.firstHalfAwayScore);\n    return resolveSelection("winner", label, stats.firstHalfHomeScore, stats.firstHalfAwayScore);
  }
  if (market === "second_half" || market === "second_half_winner") {
    const home = validNumber(stats.secondHalfHomeScore) ? stats.secondHalfHomeScore
      : validNumber(stats.firstHalfHomeScore) && homeScore >= stats.firstHalfHomeScore ? homeScore - stats.firstHalfHomeScore : null;
    const away = validNumber(stats.secondHalfAwayScore) ? stats.secondHalfAwayScore
      : validNumber(stats.firstHalfAwayScore) && awayScore >= stats.firstHalfAwayScore ? awayScore - stats.firstHalfAwayScore : null;
    if (home === null || away === null) return "manual";
    if (/over|under|mas de|menos de/i.test(label)) return totalOutcome(label, home + away);\n    return resolveSelection("winner", label, home, away);
  }
  if (market.includes("corner")) {
    if (!validNumber(stats.homeCorners) || !validNumber(stats.awayCorners)) return "manual";
    if (market.includes("home") || market.includes("local")) return sideTotal(label, stats.homeCorners, stats.awayCorners);
    if (market.includes("away") || market.includes("visitante")) return sideTotal(label, stats.awayCorners, stats.homeCorners);
    return totalOutcome(label, stats.homeCorners + stats.awayCorners);
  }
  if (market.includes("card") || market.includes("tarjeta")) {
    const redOnly = market.includes("red") || market.includes("roja");
    const yellowOnly = market.includes("yellow") || market.includes("amarilla");
    const home = redOnly ? stats.homeRedCards : yellowOnly ? stats.homeYellowCards : stats.homeCards;
    const away = redOnly ? stats.awayRedCards : yellowOnly ? stats.awayYellowCards : stats.awayCards;
    if (!validNumber(home) || !validNumber(away)) return "manual";
    if (market.includes("home") || market.includes("local")) return totalOutcome(label, home);
    if (market.includes("away") || market.includes("visitante")) return totalOutcome(label, away);
    return totalOutcome(label, home + away);
  }
  if (market.startsWith("player_")) return playerOutcome(market, label, stats);
  return resolveSelection(type, label, homeScore, awayScore);
}
