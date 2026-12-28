/**
 * Plantillas de mercados del panel de admin.
 * Las etiquetas deben coincidir con settlement.ts para evitar resoluciones manuales.
 */
export type TemplateId =
  | "winner" | "double_chance" | "over_under" | "both_score" | "handicap"
  | "team_total_home" | "team_total_away" | "total_odd_even"
  | "clean_sheet_home" | "clean_sheet_away" | "exact_score" | "custom";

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
    case "custom": {
      const name = options.customName?.trim();
      const labels = (options.customLabels ?? []).map(label => label.trim()).filter(Boolean);
      if (!name || labels.length < 2 || labels.length > 12) return null;
      return { type: "custom", name, labels, manual: true };
    }
  }
}
