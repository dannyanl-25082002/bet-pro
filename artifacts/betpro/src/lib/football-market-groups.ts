/** Grupos de mercados adaptados al deporte del evento. */
export const FOOTBALL_MARKET_GROUPS = [
  { id: "main", label: "Resultado y goles", types: ["winner", "double_chance", "both_score", "over_under", "handicap", "team_total_home", "team_total_away", "total_odd_even"] },
  { id: "score", label: "Marcador y combinados", types: ["exact_score", "result_btts", "double_chance_btts", "winner_total", "draw_total", "btts_total"] },
  { id: "halves", label: "Tiempos", types: ["first_half", "second_half", "half_time_result", "half_result", "half_totals", "goals_both_halves"] },
  { id: "corners", label: "Saques de esquina", types: ["corners", "first_half_corners", "second_half_corners"] },
  { id: "players", label: "Estadísticas de jugadores", types: ["player_stats", "player_goals", "player_cards", "player_shots"] },
  { id: "other", label: "Otros mercados", types: [] },
] as const;

const SPORT_GROUPS: Record<string, Array<{ id: string; label: string; types: string[] }>> = {
  basketball: [
    { id: "main", label: "Resultado y puntos", types: ["winner", "over_under", "team_total_home", "team_total_away", "handicap"] },
    { id: "periods", label: "Cuartos y mitades", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
  tennis: [
    { id: "main", label: "Ganador del partido", types: ["winner"] },
    { id: "sets", label: "Sets y juegos", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
  baseball: [
    { id: "main", label: "Resultado y carreras", types: ["winner", "over_under", "team_total_home", "team_total_away", "handicap"] },
    { id: "innings", label: "Entradas", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
  volleyball: [
    { id: "main", label: "Ganador", types: ["winner"] },
    { id: "sets", label: "Sets y puntos", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
  mma: [
    { id: "main", label: "Ganador del combate", types: ["winner"] },
    { id: "method", label: "Método y ronda", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
  boxing: [
    { id: "main", label: "Ganador del combate", types: ["winner"] },
    { id: "method", label: "Método y ronda", types: ["custom"] },
    { id: "other", label: "Otros mercados", types: [] },
  ],
};

function sportKey(value: string): string {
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

export function getSportMarketGroups(sportName: string) {
  return sportKey(sportName) === "football" ? FOOTBALL_MARKET_GROUPS : SPORT_GROUPS[sportKey(sportName)] ?? [{ id: "main", label: "Resultado", types: ["winner"] }, { id: "other", label: "Otros mercados", types: [] }];
}

export function getSportMarketGroup(type: string, sportName: string): string {
  return getSportMarketGroups(sportName).find(group => (group.types as readonly string[]).includes(type))?.id ?? "other";
}

export function getFootballMarketGroup(type: string): string {
  return getSportMarketGroup(type, "football");
}
