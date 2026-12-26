/**
 * Plantillas de mercados del panel de admin.
 * Las etiquetas de cada plantilla están elegidas para que la liquidación automática del servidor
 * (api-server/src/lib/settlement.ts) las entienda; hay un test que lo comprueba. Si cambias una etiqueta aquí,
 * actualiza ese test, o las selecciones irán a "resolución manual".
 */
export type TemplateId = "winner" | "double_chance" | "over_under" | "both_score" | "handicap" | "custom";

export interface MarketTemplate {
  id: TemplateId;
  label: string;
  /** Parámetro numérico que pide la plantilla (la línea del total o del hándicap). */
  line?: { label: string; defaultValue: number };
}

export const TEMPLATES: MarketTemplate[] = [
  { id: "winner", label: "Resultado final (1X2)" },
  { id: "double_chance", label: "Doble oportunidad" },
  { id: "over_under", label: "Más / Menos de", line: { label: "Línea (por ejemplo 2.5)", defaultValue: 2.5 } },
  { id: "both_score", label: "Ambos anotan" },
  { id: "handicap", label: "Hándicap", line: { label: "Línea del local (por ejemplo -1)", defaultValue: -1 } },
  { id: "custom", label: "Personalizado (se resuelve a mano)" },
];

/** Número con signo explícito: +1, -1.5, 0. */
export function signed(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${value}` : `${value}`;
}

/** Las líneas de cuarto de punto (x.25, x.75) no las liquida el sistema solo. */
export function isManualLine(value: number): boolean {
  return Math.abs((value * 2) % 1) > 1e-9;
}

export interface BuiltMarket {
  type: string;
  name: string;
  labels: string[];
  /** true si el mercado terminará en resolución manual. */
  manual: boolean;
}

export function buildMarket(id: TemplateId, options: { line?: number; customName?: string; customLabels?: string[] } = {}): BuiltMarket | null {
  switch (id) {
    case "winner":
      return { type: "winner", name: "Resultado Final", labels: ["Local", "Empate", "Visitante"], manual: false };
    case "double_chance":
      return { type: "double_chance", name: "Doble Oportunidad", labels: ["Local o Empate", "Empate o Visitante", "Local o Visitante"], manual: false };
    case "both_score":
      return { type: "both_score", name: "Ambos Anotan", labels: ["Sí", "No"], manual: false };
    case "over_under": {
      const line = options.line;
      if (line === undefined || !Number.isFinite(line) || line <= 0) return null;
      return { type: "over_under", name: `Total ${line}`, labels: [`Más de ${line}`, `Menos de ${line}`], manual: isManualLine(line) };
    }
    case "handicap": {
      const line = options.line;
      if (line === undefined || !Number.isFinite(line)) return null;
      return { type: "handicap", name: `Hándicap ${signed(line)}`, labels: [`Local ${signed(line)}`, `Visitante ${signed(-line)}`], manual: isManualLine(line) };
    }
    case "custom": {
      const name = options.customName?.trim();
      const labels = (options.customLabels ?? []).map(label => label.trim()).filter(Boolean);
      if (!name || labels.length < 2 || labels.length > 12) return null;
      return { type: "custom", name, labels, manual: true };
    }
  }
}
