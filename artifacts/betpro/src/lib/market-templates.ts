/**
 * Plantillas de mercados del panel de admin.
 * Las etiquetas deben coincidir con settlement.ts para evitar resoluciones manuales.
 */
export type TemplateId =
  | "winner" | "double_chance" | "over_under" | "both_score" | "handicap"
  | "team_total_home" | "team_total_away" | "total_odd_even"
  | "clean_sheet_home" | "clean_sheet_away" | "exact_score" | "custom"
  | "first_goal" | "last_goal" | "cards" | "corners" | "first_half" | "second_half"
  | "result_btts" | "double_chance_btts" | "winner_total" | "draw_total" | "btts_total"
  | "half_time_result" | "half_result" | "half_totals" | "goals_both_halves"
  | "first_half_corners" | "second_half_corners" | "player_stats" | "player_goals" | "player_cards" | "player_shots";

export interface MarketTemplate {
  id: TemplateId;
  label: string;
  line?: { label: string; defaultValue: number };
}

export const TEMPLATES: MarketTemplate[] = [
  { id: "winner", label: "Resultado final (1X2)" },
  { id: "double_chance", label: "Doble oportunidad" },
  { id: "over_under", label: "Total de goles - Más / Menos", line: { label: "Línea (ej. 2.5)", defaultValue: 2.5 } },
  { id: "both_score", label: "Ambos equipos anotan" },
  { id: "team_total_home", label: "Goles del equipo local - Más / Menos", line: { label: "Línea local (ej. 1.5)", defaultValue: 1.5 } },
  { id: "team_total_away", label: "Goles del equipo visitante - Más / Menos", line: { label: "Línea visitante (ej. 1.5)", defaultValue: 1.5 } },
  { id: "handicap", label: "Hándicap", line: { label: "Línea del local (ej. -1)", defaultValue: -1 } },
  { id: "total_odd_even", label: "Total de goles - Par / Impar" },
  { id: "clean_sheet_home", label: "Local mantiene portería a cero" },
  { id: "clean_sheet_away", label: "Visitante mantiene portería a cero" },
  { id: "exact_score", label: "Marcador exacto" },
  { id: "first_goal", label: "Tiempo del primer gol" },
  { id: "last_goal", label: "Tiempo del último gol" },
  { id: "cards", label: "Tarjetas (resolución manual)" },
  { id: "corners", label: "Saques de esquina (resolución manual)" },
  { id: "first_half", label: "Primera mitad (resolución manual)" },
  { id: "second_half", label: "Segunda mitad (resolución manual)" },
  { id: "result_btts", label: "1X2 + ambos equipos anotarán (manual)" },
  { id: "double_chance_btts", label: "Doble oportunidad + ambos anotarán (manual)" },
  { id: "winner_total", label: "Resultado + total (manual)" },
  { id: "draw_total", label: "Empate + total (manual)" },
  { id: "btts_total", label: "Ambos anotan + total (manual)" },
  { id: "half_time_result", label: "Resultado al descanso (manual)" },
  { id: "half_result", label: "Resultado primera/segunda mitad (manual)" },
  { id: "half_totals", label: "Totales por mitad (manual)" },
  { id: "goals_both_halves", label: "Goles en ambas mitades (manual)" },
  { id: "first_half_corners", label: "Córners primera mitad (manual)" },
  { id: "second_half_corners", label: "Córners segunda mitad (manual)" },
  { id: "player_stats", label: "Estadísticas de jugadores (manual)" },
  { id: "player_goals", label: "Goles de jugadores (manual)" },
  { id: "player_cards", label: "Tarjetas de jugadores (manual)" },
  { id: "player_shots", label: "Tiros de jugadores (manual)" },
  { id: "custom", label: "Personalizado (resolución manual)" },
];

export function signed(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${value}` : `${value}`;
}

/** Líneas x.25 y x.75 requieren revisión manual. */
export function isManualLine(value: number): boolean {
  return Math.abs((value * 2) % 1) > 1e-9;
}

export interface BuiltMarket {
  type: string;
  name: string;
  labels: string[];
  manual: boolean;
}

export function buildMarket(id: TemplateId, options: { line?: number; customName?: string; customLabels?: string[] } = {}): BuiltMarket | null {
  switch (id) {
    case "winner":
      return { type: "winner", name: "Resultado Final", labels: ["Local", "Empate", "Visitante"], manual: false };
    case "double_chance":
      return { type: "double_chance", name: "Doble Oportunidad", labels: ["Local o Empate", "Empate o Visitante", "Local o Visitante"], manual: false };
    case "both_score":
      return { type: "both_score", name: "Ambos Equipos Anotan", labels: ["Sí", "No"], manual: false };
    case "over_under": {
      const line = options.line;
      if (line === undefined || !Number.isFinite(line) || line <= 0) return null;
      return { type: "over_under", name: `Total de goles ${line}`, labels: [`Más de ${line}`, `Menos de ${line}`], manual: isManualLine(line) };
    }
    case "team_total_home":
    case "team_total_away": {
      const line = options.line;
      if (line === undefined || !Number.isFinite(line) || line < 0) return null;
      const side = id === "team_total_home" ? "Local" : "Visitante";
      return { type: id, name: `Goles del ${side.toLowerCase()} ${line}`, labels: [`Más de ${line}`, `Menos de ${line}`], manual: isManualLine(line) };
    }
    case "handicap": {
      const line = options.line;
      if (line === undefined || !Number.isFinite(line)) return null;
      return { type: "handicap", name: `Hándicap ${signed(line)}`, labels: [`Local ${signed(line)}`, `Visitante ${signed(-line)}`], manual: isManualLine(line) };
    }
    case "total_odd_even":
      return { type: "total_odd_even", name: "Total de goles: Par / Impar", labels: ["Par", "Impar"], manual: false };
    case "clean_sheet_home":
    case "clean_sheet_away": {
      const side = id === "clean_sheet_home" ? "Local" : "Visitante";
      return { type: id, name: `${side} mantiene portería a cero`, labels: ["Sí", "No"], manual: false };
    }
    case "exact_score":
      return { type: "exact_score", name: "Marcador exacto", labels: ["1-0", "2-0", "2-1", "3-0", "3-1", "3-2", "0-0", "0-1", "0-2", "1-1", "1-2", "2-2"], manual: false };
    case "first_goal":
      return { type: id, name: "Tiempo del primer gol", labels: ["Antes del minuto 15", "Minutos 15-30", "Minutos 31-45", "Minutos 46-60", "Minutos 61-75", "Minutos 76-90", "Sin goles"], manual: true };
    case "last_goal":
      return { type: id, name: "Tiempo del último gol", labels: ["Antes del minuto 15", "Minutos 15-30", "Minutos 31-45", "Minutos 46-60", "Minutos 61-75", "Minutos 76-90", "Sin goles"], manual: true };
    case "cards": case "corners": case "first_half_corners": case "second_half_corners":
      return { type: id, name: TEMPLATES.find(template => template.id === id)?.label ?? id, labels: options.customLabels?.filter(Boolean) ?? ["Más de 8.5", "Menos de 8.5"], manual: true };
    case "result_btts":
      return { type: id, name: "1X2 + ambos equipos anotarán", labels: options.customLabels?.filter(Boolean) ?? ["Local y Sí", "Local y No", "Empate y Sí", "Empate y No", "Visitante y Sí", "Visitante y No"], manual: true };
    case "double_chance_btts":
      return { type: id, name: "Doble oportunidad + ambos equipos anotarán", labels: options.customLabels?.filter(Boolean) ?? ["1X y Sí", "1X y No", "12 y Sí", "12 y No", "X2 y Sí", "X2 y No"], manual: true };
    case "winner_total": case "draw_total": case "btts_total":
      return { type: id, name: TEMPLATES.find(template => template.id === id)?.label ?? id, labels: options.customLabels?.filter(Boolean) ?? ["Opción 1", "Opción 2", "Opción 3", "Opción 4"], manual: true };
    case "first_half": case "second_half": case "half_time_result": case "half_result":
      return { type: id, name: TEMPLATES.find(template => template.id === id)?.label ?? id, labels: options.customLabels?.filter(Boolean) ?? ["Local", "Empate", "Visitante"], manual: true };
    case "half_totals": case "goals_both_halves":
      return { type: id, name: TEMPLATES.find(template => template.id === id)?.label ?? id, labels: options.customLabels?.filter(Boolean) ?? ["Más de 0.5", "Menos de 0.5"], manual: true };
    case "player_stats": case "player_goals": case "player_cards": case "player_shots":
      return { type: id, name: TEMPLATES.find(template => template.id === id)?.label ?? id, labels: options.customLabels?.filter(Boolean) ?? ["Opción 1", "Opción 2"], manual: true };
    case "custom": {
      const name = options.customName?.trim();
      const labels = (options.customLabels ?? []).map(label => label.trim()).filter(Boolean);
      if (!name || labels.length < 2 || labels.length > 12) return null;
      return { type: "custom", name, labels, manual: true };
    }
  }
}


/** Plantillas separadas por disciplina. Los mercados no soportados por datos verificables quedan manuales. */
export interface SportMarketTemplate {
  id: string;
  label: string;
  line?: { label: string; defaultValue: number };
}
const SPORT_TEMPLATES: Record<string, SportMarketTemplate[]> = {
  basketball: [
    { id: "basketball_winner", label: "Ganador del partido" },
    { id: "basketball_handicap", label: "Hándicap de puntos", line: { label: "Hándicap (ej. -4.5)", defaultValue: -4.5 } },
    { id: "basketball_total_points", label: "Total de puntos - Más / Menos", line: { label: "Línea de puntos", defaultValue: 210.5 } },
    { id: "basketball_home_points", label: "Puntos del equipo local", line: { label: "Línea de puntos", defaultValue: 105.5 } },
    { id: "basketball_away_points", label: "Puntos del equipo visitante", line: { label: "Línea de puntos", defaultValue: 105.5 } },
    { id: "basketball_quarter_winner", label: "Ganador de un cuarto (manual)" },
    { id: "basketball_half_winner", label: "Ganador de una mitad (manual)" },
    { id: "basketball_custom", label: "Mercado especial de baloncesto (manual)" },
  ],
  tennis: [
    { id: "tennis_winner", label: "Ganador del partido" },
    { id: "tennis_set_winner", label: "Ganador de un set (manual)" },
    { id: "tennis_total_games", label: "Total de juegos (manual)", line: { label: "Línea de juegos", defaultValue: 22.5 } },
    { id: "tennis_games_handicap", label: "Hándicap de juegos (manual)", line: { label: "Hándicap de juegos", defaultValue: -2.5 } },
    { id: "tennis_exact_sets", label: "Resultado exacto en sets (manual)" },
    { id: "tennis_custom", label: "Mercado especial de tenis (manual)" },
  ],
  baseball: [
    { id: "baseball_winner", label: "Ganador del partido" },
    { id: "baseball_run_line", label: "Hándicap de carreras", line: { label: "Hándicap", defaultValue: -1.5 } },
    { id: "baseball_total_runs", label: "Total de carreras - Más / Menos", line: { label: "Línea de carreras", defaultValue: 8.5 } },
    { id: "baseball_home_runs", label: "Carreras del equipo local", line: { label: "Línea de carreras", defaultValue: 4.5 } },
    { id: "baseball_away_runs", label: "Carreras del equipo visitante", line: { label: "Línea de carreras", defaultValue: 4.5 } },
    { id: "baseball_inning_winner", label: "Ganador por entrada (manual)" },
    { id: "baseball_custom", label: "Mercado especial de béisbol (manual)" },
  ],
  volleyball: [
    { id: "volleyball_winner", label: "Ganador del partido" },
    { id: "volleyball_set_winner", label: "Ganador de un set (manual)" },
    { id: "volleyball_total_sets", label: "Total de sets (manual)", line: { label: "Línea de sets", defaultValue: 3.5 } },
    { id: "volleyball_set_handicap", label: "Hándicap de sets (manual)", line: { label: "Hándicap", defaultValue: -1.5 } },
    { id: "volleyball_total_points", label: "Total de puntos (manual)", line: { label: "Línea de puntos", defaultValue: 180.5 } },
    { id: "volleyball_custom", label: "Mercado especial de voleibol (manual)" },
  ],
  mma: [
    { id: "combat_winner", label: "Ganador del combate" },
    { id: "combat_method", label: "Método de victoria (manual)" },
    { id: "combat_round", label: "Ronda de finalización (manual)" },
    { id: "combat_distance", label: "El combate llega a la distancia (manual)" },
    { id: "combat_custom", label: "Mercado especial de combate (manual)" },
  ],
  boxing: [
    { id: "combat_winner", label: "Ganador del combate" },
    { id: "combat_method", label: "Método de victoria (manual)" },
    { id: "combat_round", label: "Ronda de finalización (manual)" },
    { id: "combat_distance", label: "El combate llega a la distancia (manual)" },
    { id: "combat_custom", label: "Mercado especial de boxeo (manual)" },
  ],
};

export function normalizeSportKey(value: string): string {
  const normalized = value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  if (normalized.includes("basket") || normalized.includes("balonc")) return "basketball";
  if (normalized.includes("tenis") || normalized.includes("tennis")) return "tennis";
  if (normalized.includes("baseball") || normalized.includes("beisbol") || normalized.includes("béisbol")) return "baseball";
  if (normalized.includes("volley") || normalized.includes("voleib")) return "volleyball";
  if (normalized.includes("mma") || normalized.includes("artes marciales")) return "mma";
  if (normalized.includes("box")) return "boxing";
  if (normalized.includes("futbol") || normalized.includes("football") || normalized.includes("soccer")) return "football";
  return "unknown";
}

export function getSportMarketTemplates(sportName: string): SportMarketTemplate[] {
  const key = normalizeSportKey(sportName);
  return key === "football" ? TEMPLATES : SPORT_TEMPLATES[key] ?? [{ id: "unknown_winner", label: "Ganador del evento" }, { id: "unknown_custom", label: "Mercado personalizado (manual)" }];
}

export function buildSportMarket(
  id: string,
  sportName: string,
  options: { line?: number; customName?: string; customLabels?: string[] } = {},
): BuiltMarket | null {
  const key = normalizeSportKey(sportName);
  if (key === "football") return buildMarket(id as TemplateId, options);
  const line = options.line;
  const overUnder = (name: string): BuiltMarket | null => {
    if (line === undefined || !Number.isFinite(line) || line <= 0) return null;
    return { type: "over_under", name: `${name} ${line}`, labels: [`Más de ${line}`, `Menos de ${line}`], manual: isManualLine(line) };
  };
  const teamTotal = (side: "home" | "away", unit: string): BuiltMarket | null => {
    if (line === undefined || !Number.isFinite(line) || line < 0) return null;
    const label = side === "home" ? "Local" : "Visitante";
    return { type: side === "home" ? "team_total_home" : "team_total_away", name: `${unit} del ${label.toLowerCase()} ${line}`, labels: [`Más de ${line}`, `Menos de ${line}`], manual: isManualLine(line) };
  };
  const manual = (name: string, labels?: string[]): BuiltMarket => {
    const supplied = options.customLabels?.filter(Boolean);
    return { type: "custom", name, labels: labels ?? (supplied?.length ? supplied : ["Opción 1", "Opción 2"]), manual: true };
  };
  switch (id) {
    case "basketball_winner": case "tennis_winner": case "baseball_winner": case "volleyball_winner": case "combat_winner": case "unknown_winner":
      return { type: "winner", name: key === "mma" || key === "boxing" ? "Ganador del combate" : "Ganador del partido", labels: key === "mma" || key === "boxing" ? ["Local", "Empate", "Visitante"] : ["Local", "Visitante"], manual: false };
    case "basketball_handicap": case "baseball_run_line": {
      if (line === undefined || !Number.isFinite(line)) return null;
      return { type: "handicap", name: key === "baseball" ? `Hándicap de carreras ${signed(line)}` : `Hándicap de puntos ${signed(line)}`, labels: [`Local ${signed(line)}`, `Visitante ${signed(-line)}`], manual: isManualLine(line) };
    }
    case "basketball_total_points": return overUnder("Total de puntos");
    case "baseball_total_runs": return overUnder("Total de carreras");
    case "basketball_home_points": return teamTotal("home", "Puntos");
    case "basketball_away_points": return teamTotal("away", "Puntos");
    case "baseball_home_runs": return teamTotal("home", "Carreras");
    case "baseball_away_runs": return teamTotal("away", "Carreras");
    case "basketball_quarter_winner": return manual("Ganador del cuarto", ["Local", "Visitante"]);
    case "basketball_half_winner": return manual("Ganador de la mitad", ["Local", "Visitante"]);
    case "tennis_set_winner": return manual("Ganador del set", ["Local", "Visitante"]);
    case "tennis_total_games": return manual(`Total de juegos ${line ?? ""}`, line === undefined ? undefined : [`Más de ${line}`, `Menos de ${line}`]);
    case "tennis_games_handicap": return manual(`Hándicap de juegos ${line ?? ""}`, line === undefined ? undefined : [`Local ${signed(line)}`, `Visitante ${signed(-line)}`]);
    case "tennis_exact_sets": return manual("Resultado exacto en sets", ["2-0", "2-1", "0-2", "1-2", "3-0", "3-1", "3-2", "0-3", "1-3", "2-3"]);
    case "baseball_inning_winner": return manual("Ganador por entrada", ["Local", "Empate", "Visitante"]);
    case "volleyball_set_winner": return manual("Ganador del set", ["Local", "Visitante"]);
    case "volleyball_total_sets": return manual(`Total de sets ${line ?? ""}`, line === undefined ? undefined : [`Más de ${line}`, `Menos de ${line}`]);
    case "volleyball_set_handicap": return manual(`Hándicap de sets ${line ?? ""}`, line === undefined ? undefined : [`Local ${signed(line)}`, `Visitante ${signed(-line)}`]);
    case "volleyball_total_points": return manual(`Total de puntos ${line ?? ""}`, line === undefined ? undefined : [`Más de ${line}`, `Menos de ${line}`]);
    case "combat_method": return manual("Método de victoria", ["KO/TKO", "Sumisión", "Decisión"]);
    case "combat_round": return manual("Ronda de finalización", ["Ronda 1", "Ronda 2", "Ronda 3", "Ronda 4", "Ronda 5"]);
    case "combat_distance": return manual("¿El combate llega a la distancia?", ["Sí", "No"]);
    case "basketball_custom": return manual(options.customName?.trim() || "Mercado especial de baloncesto");
    case "tennis_custom": return manual(options.customName?.trim() || "Mercado especial de tenis");
    case "baseball_custom": return manual(options.customName?.trim() || "Mercado especial de béisbol");
    case "volleyball_custom": return manual(options.customName?.trim() || "Mercado especial de voleibol");
    case "combat_custom": return manual(options.customName?.trim() || "Mercado especial de combate");
    case "unknown_custom": return manual(options.customName?.trim() || "Mercado personalizado");
    default: return null;
  }
}
