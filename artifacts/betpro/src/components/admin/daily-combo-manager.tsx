import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

const apiGet = <T,>(path: string) => customFetch<T>(path);
const apiSend = <T,>(method: string, path: string, body?: unknown) => customFetch<T>(path, {
  method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
});

type ComboItem = { eventId: number; marketId: number; oddsId: number; eventName: string; marketName: string; oddsLabel: string; oddsValue: number };
export default function DailyComboManager() {
  const { toast } = useToast();
  const client = useQueryClient();
  const [date, setDate] = useState(new Date().toLocaleDateString("en-CA"));
  const [title, setTitle] = useState("Combo del Día");
  const [description, setDescription] = useState("");
  const [eventId, setEventId] = useState("");
  const [marketId, setMarketId] = useState("");
  const [oddsId, setOddsId] = useState("");
  const [items, setItems] = useState<ComboItem[]>([]);
  const eventsQuery = useQuery({ queryKey: ["daily-combo-admin-events"], queryFn: () => apiGet<any>("/api/events/admin?page=1&limit=100") });
  const detailQuery = useQuery({ queryKey: ["daily-combo-admin-event", eventId], enabled: !!eventId, queryFn: () => apiGet<any>(`/api/events/admin/${eventId}`) });
  const combosQuery = useQuery({ queryKey: ["daily-combo-admin-list"], queryFn: () => apiGet<any[]>("/api/daily-combos/admin") });
  const events: any[] = eventsQuery.data?.data ?? [];
  const markets: any[] = detailQuery.data?.markets ?? [];
  const chosenMarket = markets.find(market => String(market.id) === marketId);
  const odds: any[] = (chosenMarket?.odds ?? []).filter((odd: any) => odd.isActive && Number(odd.value) >= 1.01);
  const chosenOdd = odds.find(odd => String(odd.id) === oddsId);

  const save = useMutation({
    mutationFn: () => apiSend<any>("POST", "/api/daily-combos/admin", {
      date, title, description, items: items.map(item => ({ eventId: item.eventId, marketId: item.marketId, oddsId: item.oddsId })),
    }),
    onSuccess: () => { toast({ title: "Combo guardado", description: "Quedó como borrador; publícalo después de revisarlo." }); client.invalidateQueries({ queryKey: ["daily-combo-admin-list"] }); },
    onError: (error: any) => toast({ title: "No se pudo guardar", description: error?.data?.error ?? "Comprueba eventos, mercados y cuotas.", variant: "destructive" }),
  });
  const publish = useMutation({
    mutationFn: (id: number) => apiSend<any>("PATCH", `/api/daily-combos/admin/${id}`, { status: "published" }),
    onSuccess: () => { toast({ title: "Combo publicado" }); client.invalidateQueries({ queryKey: ["daily-combo-admin-list"] }); client.invalidateQueries({ queryKey: ["daily-combo", "today"] }); },
    onError: (error: any) => toast({ title: "No se pudo publicar", description: error?.data?.error ?? "Revisa que todas las selecciones sigan disponibles.", variant: "destructive" }),
  });
  const addItem = () => {
    if (!chosenMarket || !chosenOdd || !eventId) return;
    if (items.some(item => item.eventId === Number(eventId))) {
      toast({ title: "Evento repetido", description: "El Combo del Día requiere eventos diferentes.", variant: "destructive" });
      return;
    }
    const event = events.find(item => Number(item.id) === Number(eventId));
    const next = { eventId: Number(eventId), marketId: Number(marketId), oddsId: Number(oddsId),
      eventName: `${event?.homeTeam?.name ?? "Local"} vs ${event?.awayTeam?.name ?? "Visitante"}`,
      marketName: chosenMarket.name, oddsLabel: chosenOdd.label, oddsValue: Number(chosenOdd.value) };
    setItems(current => [...current, next]);
    setMarketId(""); setOddsId("");
  };
  const totalOdds = useMemo(() => items.reduce((total, item) => total * item.oddsValue, 1), [items]);

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div>
        <h2 className="font-bold text-lg">Combo del Día</h2>
        <p className="text-xs text-muted-foreground">Selecciona eventos distintos con mercados y cuotas activas. Guardar crea un borrador; publicar lo muestra en la portada.</p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1"><Label>Fecha</Label><Input type="date" value={date} onChange={e => setDate(e.target.value)} /></div>
        <div className="space-y-1"><Label>Título</Label><Input value={title} onChange={e => setTitle(e.target.value)} maxLength={120} /></div>
        <div className="space-y-1 sm:col-span-2"><Label>Descripción</Label><Input value={description} onChange={e => setDescription(e.target.value)} maxLength={500} /></div>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1"><Label>Evento</Label>
          <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={eventId} onChange={e => { setEventId(e.target.value); setMarketId(""); setOddsId(""); }}>
            <option value="">Selecciona evento</option>
            {events.filter(event => ["upcoming","live"].includes(event.status)).map(event => <option key={event.id} value={event.id}>{event.homeTeam?.name} vs {event.awayTeam?.name}</option>)}
          </select>
        </div>
        <div className="space-y-1"><Label>Mercado</Label>
          <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={marketId} disabled={!eventId} onChange={e => { setMarketId(e.target.value); setOddsId(""); }}>
            <option value="">Selecciona mercado</option>
            {markets.filter(market => market.isActive && !market.isLocked).map(market => <option key={market.id} value={market.id}>{market.name}</option>)}
          </select>
        </div>
        <div className="space-y-1"><Label>Selección/cuota</Label>
          <select className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={oddsId} disabled={!marketId} onChange={e => setOddsId(e.target.value)}>
            <option value="">Selecciona cuota</option>
            {odds.map(odd => <option key={odd.id} value={odd.id}>{odd.label} · {Number(odd.value).toFixed(2)}</option>)}
          </select>
        </div>
      </div>
      <Button size="sm" variant="outline" onClick={addItem} disabled={!chosenOdd || items.length >= 10}>Añadir selección</Button>
      {items.length > 0 && <div className="space-y-2">
        {items.map(item => <div key={item.oddsId} className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-xs">
          <div><p className="font-semibold">{item.eventName}</p><p className="text-muted-foreground">{item.marketName} · {item.oddsLabel} · {item.oddsValue.toFixed(2)}</p></div>
          <button type="button" className="text-destructive" onClick={() => setItems(current => current.filter(row => row.oddsId !== item.oddsId))}>Quitar</button>
        </div>)}
        <p className="text-sm font-bold">Cuota combinada orientativa: {totalOdds.toFixed(2)}</p>
      </div>}
      <Button onClick={() => save.mutate()} disabled={save.isPending || items.length < 2 || !date || title.trim().length < 3}>
        {save.isPending ? "Guardando..." : "Guardar borrador"}
      </Button>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="text-sm font-semibold">Combos guardados</p>
        {(combosQuery.data ?? []).map((combo: any) => <div key={combo.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span>{combo.comboDate} · {combo.title} · {combo.selectionCount} selecciones · {combo.status}</span>
          {combo.status !== "published" && <Button size="sm" variant="outline" disabled={publish.isPending} onClick={() => publish.mutate(Number(combo.id))}>Publicar</Button>}
        </div>)}
        {combosQuery.isError && <p className="text-xs text-destructive">No se pudo cargar la lista de combos.</p>}
      </div>
    </section>
  );
}
