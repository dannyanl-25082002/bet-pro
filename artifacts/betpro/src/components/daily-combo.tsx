import { useQuery } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { useBetSlip } from "@/lib/betslip";
import { useState } from "react";
import { Sparkles, Plus } from "lucide-react";

type DailyComboSelection = {
  eventId: number; marketId: number; oddsId: number; eventName: string;
  marketName: string; oddsLabel: string; oddsValue: number; startTime: string;
};
type DailyComboResponse = { combo: null | {
  id: number; comboDate: string; title: string; description: string;
  totalOdds: number; selections: DailyComboSelection[];
} };

export default function DailyCombo() {
  const { addSelection, setIsOpen, selections: currentSelections, combinationMode } = useBetSlip();
  const [message, setMessage] = useState("");
  const { data, isLoading } = useQuery({
    queryKey: ["daily-combo", "today"],
    queryFn: () => customFetch<DailyComboResponse>("/api/daily-combos/today"),
    staleTime: 30000,
    refetchInterval: 60000,
    retry: false,
  });
  const combo = data?.combo;
  if (isLoading || !combo) return null;

  const addToSlip = () => {
    if (currentSelections.length > 0) {
      setMessage("Vacía el cupón antes de añadir el Combo del Día para no mezclar selecciones.");
      return;
    }
    if (combinationMode !== "standard") {
      setMessage("Cambia el modo de combinación a estándar antes de añadir el Combo del Día.");
      return;
    }
    for (const item of combo.selections) {
      const accepted = addSelection({
        eventId: item.eventId,
        marketId: item.marketId,
        oddsId: item.oddsId,
        oddsValue: Number(item.oddsValue),
        eventName: item.eventName,
        marketName: item.marketName,
        oddsLabel: item.oddsLabel,
      });
      if (!accepted) {
        setMessage("No se pudo añadir una selección por incompatibilidad con el cupón.");
        return;
      }
    }
    setMessage("Selecciones añadidas. Las cuotas se validarán de nuevo al confirmar.");
    setIsOpen(true);
  };

  const canAdd = currentSelections.length === 0 && combinationMode === "standard";

  return (
    <section className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3" aria-label="Combo del Día">
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <h2 className="font-bold">Combo del Día</h2>
        <span className="ml-auto text-xs font-semibold text-primary">Cuota orientativa {Number(combo.totalOdds).toFixed(2)}</span>
      </div>
      <div>
        <p className="font-semibold">{combo.title}</p>
        {combo.description && <p className="mt-1 text-sm text-muted-foreground">{combo.description}</p>}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {combo.selections.map(item => (
          <article key={item.oddsId} className="rounded-lg border border-border bg-card p-3">
            <p className="text-sm font-semibold">{item.eventName}</p>
            <p className="mt-1 text-xs text-muted-foreground">{item.marketName} · {item.oddsLabel}</p>
            <p className="mt-1 text-sm font-bold text-primary">{Number(item.oddsValue).toFixed(2)}x</p>
          </article>
        ))}
      </div>
      <button type="button" onClick={addToSlip} disabled={!canAdd} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">
        <Plus className="h-4 w-4" /> Añadir selecciones al cupón
      </button>
      {!canAdd && <p className="text-xs text-muted-foreground">Vacía el cupón y selecciona el modo estándar para cargar este combo.</p>}
      {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
      <p className="text-[11px] text-muted-foreground">Las cuotas y disponibilidad se comprueban nuevamente al realizar la apuesta.</p>
    </section>
  );
}
