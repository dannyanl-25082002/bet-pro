/** Compatibilidad de mercados por disciplina. Se usa tanto en escritura como en lectura pública. */
export const MARKET_TYPES = [
  "winner", "double_chance", "over_under", "handicap", "both_score", "exact_score",
  "team_total_home", "team_total_away", "total_odd_even", "clean_sheet_home", "clean_sheet_away",
  "first_goal", "last_goal", "cards", "corners", "first_half", "second_half", "custom",
  "result_btts", "double_chance_btts", "winner_total", "draw_total", "btts_total",
  "half_time_result", "half_result", "half_totals", "goals_both_halves",
  "first_half_corners", "second_half_corners", "player_stats", "player_goals", "player_cards", "player_shots",
];

const COMMON_SPORT_MARKETS = ["winner", "over_under", "handicap", "team_total_home", "team_total_away", "custom"];

export function sportMarketKey(value: string): string {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (normalized.includes("basket") || normalized.includes("balonc")) return "basketball";
  if (normalized.includes("tenis") || normalized.includes("tennis")) return "tennis";
  if (normalized.includes("beisbol") || normalized.includes("baseball")) return "baseball";
  if (normalized.includes("volley") || normalized.includes("voleib")) return "volleyball";
  if (normalized.includes("mma") || normalized.includes("artes marciales")) return "mma";
  if (normalized.includes("box")) return "boxing";
  if (normalized.includes("futbol") || normalized.includes("football") || normalized.includes("soccer")) return "football";
  return "unknown";
}

export function allowedMarketsForSport(sport: string): string[] {
  switch (sportMarketKey(sport)) {
    case "basketball": case "baseball": return COMMON_SPORT_MARKETS;
    case "tennis": case "volleyball": case "mma": case "boxing": return ["winner", "custom"];
    case "football": return MARKET_TYPES;
    default: return ["winner", "custom"];
  }
}

export function isMarketAllowedForSport(type: string, sport: string): boolean {
  return allowedMarketsForSport(sport).includes(type);
}
