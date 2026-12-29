/** Validación conservadora de combinadas del mismo evento. No sustituye las reglas de liquidación. */
export type CombinationLeg = { eventId: number; marketType: string; marketName: string; label: string };

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const side = (label: string): "home" | "draw" | "away" | null => {
  const value = normalize(label);
  if (["1", "local", "home", "g1"].includes(value) || value.includes("equipo 1")) return "home";
  if (["x", "empate", "draw"].includes(value)) return "draw";
  if (["2", "visitante", "away", "g2"].includes(value) || value.includes("equipo 2")) return "away";
  return null;
};
const yesNo = (label: string): "yes" | "no" | null => {
  const value = normalize(label);
  if (value === "si" || value === "yes" || value.startsWith("si ")) return "yes";
  if (value === "no" || value.startsWith("no ")) return "no";
  return null;
};
const line = (label: string) => {
  const match = normalize(label).replace(",", ".").match(/(mas de|menos de|over|under)\s*(-?\d+(?:\.\d+)?)/);
  return match ? { direction: /^(mas de|over)/.test(match[1]) ? "over" : "under", value: Number(match[2]) } : null;
};

/** Devuelve una razón legible o null si la combinación es aceptable. */
export function getSameEventConflict(legs: CombinationLeg[]): string | null {
  if (legs.length < 2) return null;
  if (new Set(legs.map(leg => leg.eventId)).size !== 1) return "La combinada del partido solo puede contener selecciones de un mismo evento.";
  for (let i = 0; i < legs.length; i++) for (let j = i + 1; j < legs.length; j++) {
    const a = legs[i], b = legs[j];
    const at = normalize(a.marketType), bt = normalize(b.marketType);
    const al = normalize(a.label), bl = normalize(b.label);
    if (a.marketType === b.marketType && a.marketName === b.marketName) return "No puedes combinar dos opciones del mismo mercado.";
    const chanceContains = (choice: string, result: "home" | "draw" | "away" | null) => {
      if (!result) return true;
      const value = normalize(choice);
      if (value === "1x") return result !== "away";
      if (value === "x2" || value === "2x") return result !== "home";
      if (value === "12") return result !== "draw";
      const includesHome = value.includes("local") || value.includes("home");
      const includesDraw = value.includes("empate") || value.includes("draw");
      const includesAway = value.includes("visitante") || value.includes("away");
      if (!(includesHome || includesDraw || includesAway)) return true;
      return result === "home" ? includesHome : result === "draw" ? includesDraw : includesAway;
    };
    if (["winner", "1x2", "resultado"].includes(at) && ["double_chance", "doble_chance"].includes(bt)) {
      if (!chanceContains(b.label, side(a.label))) return "Las selecciones del resultado y la doble oportunidad se contradicen.";
    }
    if (["winner", "1x2", "resultado"].includes(bt) && ["double_chance", "doble_chance"].includes(at)) {
      if (!chanceContains(a.label, side(b.label))) return "Las selecciones del resultado y la doble oportunidad se contradicen.";
    }
    if (["both_score", "both_teams_to_score"].includes(at) && ["both_score", "both_teams_to_score"].includes(bt) && yesNo(a.label) && yesNo(b.label) && yesNo(a.label) !== yesNo(b.label)) return "No puedes combinar Sí y No en ambos equipos anotan.";
    const la = line(a.label), lb = line(b.label);
    if (la && lb && la.value === lb.value && la.direction !== lb.direction && at === bt) return "No puedes combinar Más de y Menos de en la misma línea.";
    if (al === bl && at === bt) return "La selección está repetida.";
  }
  return null;
}
