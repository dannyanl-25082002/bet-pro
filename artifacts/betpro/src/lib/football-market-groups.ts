/** Agrupación de mercados de fútbol para navegación. Los tipos desconocidos quedan en Otros. */
export const FOOTBALL_MARKET_GROUPS = [
  { id: "main", label: "Resultado y goles", types: ["winner", "double_chance", "both_score", "over_under", "handicap", "team_total_home", "team_total_away", "total_odd_even"] },
  { id: "score", label: "Marcador y combinados", types: ["exact_score", "result_btts", "double_chance_btts", "winner_total", "draw_total", "btts_total"] },
  { id: "halves", label: "Tiempos", types: ["first_half", "second_half", "half_time_result", "half_result", "half_totals", "goals_both_halves"] },
  { id: "corners", label: "Saques de esquina", types: ["corners", "first_half_corners", "second_half_corners"] },
  { id: "players", label: "Estadísticas de jugadores", types: ["player_stats", "player_goals", "player_cards", "player_shots"] },
  { id: "other", label: "Otros mercados", types: [] },
] as const;

export function getFootballMarketGroup(type: string): string {
  return FOOTBALL_MARKET_GROUPS.find(group => (group.types as readonly string[]).includes(type))?.id ?? "other";
}
