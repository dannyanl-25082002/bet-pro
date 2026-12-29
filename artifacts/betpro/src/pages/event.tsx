import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import Layout from "@/components/layout";
import { useGetEvent } from "@workspace/api-client-react";
import { useBetSlip } from "@/lib/betslip";
import { getSportMarketGroups, getSportMarketGroup } from "@/lib/football-market-groups";
import { cn } from "@/lib/utils";
import { ArrowLeft, CalendarClock, Zap, Search, Radio, ShieldCheck } from "lucide-react";
import ErrorState from "@/components/error-state";
import { useToast } from "@/hooks/use-toast";

export default function EventPage() {
  const params = useParams<{ id: string }>();
  const eventId = parseInt(params.id);
  const { data: event, isLoading, isError, refetch } = useGetEvent(eventId, {
    query: { queryKey: ["event", eventId], enabled: !!eventId,
      refetchInterval: (query: any) => (["finished", "cancelled"].includes(query?.state?.data?.status) ? false : 15000) } as any,
  });
  const { addSelection, selections, updateOdds } = useBetSlip();
  const { toast } = useToast();
  const [marketFilter, setMarketFilter] = useState("Todos");
  const [marketGroupFilter, setMarketGroupFilter] = useState("all");
  const [marketSearch, setMarketSearch] = useState("");
  const [clockNow, setClockNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!event) return;
    const changes: Array<{ oddsId: number; current: number }> = [];
    for (const market of (event as any).markets ?? []) for (const odd of market.odds ?? []) {
      const inSlip = selections.find(s => s.oddsId === odd.id);
      if (inSlip && Math.abs(inSlip.oddsValue - odd.value) >= 0.005) changes.push({ oddsId: odd.id, current: odd.value });
    }
    if (changes.length) {
      updateOdds(changes);
      toast({ title: "Cuotas actualizadas", description: "Algunas cuotas de tu cupón cambiaron. Revísalas antes de apostar." });
    }
  }, [event]);

  if (isLoading) return <Layout><div className="max-w-5xl mx-auto px-4 py-8 space-y-4">{[1,2,3].map(n=><div key={n} className="h-28 rounded-xl bg-card border border-border animate-pulse"/>)}</div></Layout>;
  if (isError && !event) return <Layout><div className="max-w-5xl mx-auto px-4 py-10"><ErrorState message="No se pudo cargar el evento." onRetry={() => refetch()}/></div></Layout>;
  if (!event) return <Layout><div className="py-16 text-center text-muted-foreground">Evento no encontrado</div></Layout>;

  const data = event as any;
  const markets = data.markets ?? [];
  const home = data.homeTeam?.name ?? "Local";
  const away = data.awayTeam?.name ?? "Visitante";
  const live = data.status === "live";
  const eventName = `${home} vs ${away}`;
  const activeOdds = markets.reduce((sum:number,m:any)=>sum+(m.odds ?? []).filter((o:any)=>o.isActive && !m.isLocked).length,0);
  const sportName = data.sport?.name ?? data.sport?.slug ?? "";\n  const marketGroups = getSportMarketGroups(sportName);\n  const marketNames: string[] = markets.map((m: any) => String(m.name ?? "").trim()).filter((name: string) => name.length > 0);
  const categories: string[] = ["Todos", ...Array.from(new Set<string>(marketNames))];
  const visibleMarkets = markets.filter((market:any)=>
    (marketGroupFilter === "all" || getSportMarketGroup(String(market.type ?? ""), sportName) === marketGroupFilter) &&
    (marketFilter === "Todos" || market.name === marketFilter) &&
    (!marketSearch || String(market.name).toLowerCase().includes(marketSearch.toLowerCase()) ||
      (market.odds ?? []).some((odd:any)=>String(odd.label).toLowerCase().includes(marketSearch.toLowerCase())))
  );
  const formatTime = (value:string) => new Date(value).toLocaleString("es-CU",{weekday:"long",year:"numeric",month:"long",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const startsAtMs = new Date(data.startTime).getTime();
  const countdownMs = startsAtMs - clockNow;
  const countdown = countdownMs > 0 ? [Math.floor(countdownMs / 86400000), Math.floor((countdownMs % 86400000) / 3600000), Math.floor((countdownMs % 3600000) / 60000), Math.floor((countdownMs % 60000) / 1000)] : null;
  const selected = (id:number) => selections.some(s=>s.oddsId===id);
  const choose = (odd:any,market:any) => {
    const accepted = addSelection({oddsId:odd.id,eventId:data.id,marketId:market.id,oddsValue:odd.value,oddsLabel:odd.label,marketName:market.name,eventName} as any);
    if (!accepted) toast({ title: "Selección no añadida", description: "La combinada del partido solo admite selecciones del mismo evento. Limpia el boleto o cambia a combinada normal.", variant: "destructive" });
  };

  return <Layout>
    <main className="max-w-5xl mx-auto px-4 py-6 space-y-5">
      <Link href="/" className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="w-4 h-4"/>Volver a eventos</Link>
      <section className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 sm:px-6 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground"><span>{data.sport?.name ?? "Deporte"}</span><span>/</span><span>{data.league?.name ?? "Competición"}</span></div>
          {live ? <span className="inline-flex items-center gap-2 text-destructive font-bold"><span className="w-2 h-2 rounded-full bg-destructive animate-pulse"/>EN VIVO</span> : <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 text-primary px-2.5 py-1 font-semibold">PRÓXIMO</span>}
        </div>
        <div className="p-5 sm:p-8">
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-8">
            <div className="text-center min-w-0"><div className="w-14 h-14 sm:w-20 sm:h-20 mx-auto mb-3 rounded-full bg-muted flex items-center justify-center text-2xl sm:text-3xl font-black text-primary">{home[0]}</div><p className="font-bold text-sm sm:text-lg break-words">{home}</p><p className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">Local</p></div>
            <div className="text-center min-w-[76px]">
              {live ? <><p className="text-3xl sm:text-5xl font-black tabular-nums">{data.homeScore ?? 0} - {data.awayScore ?? 0}</p><p className="text-[10px] text-destructive font-bold mt-2 inline-flex items-center gap-1"><Radio className="w-3 h-3"/>MARCADOR EN VIVO</p></> : <><p className="text-2xl sm:text-3xl font-black text-muted-foreground">VS</p><p className="text-xs text-muted-foreground mt-2">Encuentro</p></>}
            </div>
            <div className="text-center min-w-0"><div className="w-14 h-14 sm:w-20 sm:h-20 mx-auto mb-3 rounded-full bg-muted flex items-center justify-center text-2xl sm:text-3xl font-black text-primary">{away[0]}</div><p className="font-bold text-sm sm:text-lg break-words">{away}</p><p className="text-[10px] uppercase tracking-wider text-muted-foreground mt-1">Visitante</p></div>
          </div>
          <div className="mt-6 pt-4 border-t border-border flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted-foreground"><span className="inline-flex items-center gap-1.5"><CalendarClock className="w-3.5 h-3.5"/>{formatTime(data.startTime)}</span>{!live && countdown && <span className="inline-flex items-center gap-1.5 font-semibold text-primary" aria-live="off">Comienza en {countdown[0]}d {String(countdown[1]).padStart(2,"0")}:{String(countdown[2]).padStart(2,"0")}:{String(countdown[3]).padStart(2,"0")}</span>}<span className="inline-flex items-center gap-1.5"><Zap className="w-3.5 h-3.5"/>{markets.length} mercados</span><span className="inline-flex items-center gap-1.5"><ShieldCheck className="w-3.5 h-3.5"/>Cuotas administradas por BetPro</span>{(data.round || data.phase || data.venue) && <span className="inline-flex items-center gap-1.5">{[data.round, data.phase, data.venue].filter(Boolean).join(" · ")}</span>}</div>
        </div>
      </section>
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-black">Mercados de apuesta</h2><p className="text-xs text-muted-foreground mt-1">{activeOdds} selecciones disponibles · cuotas actualizadas automáticamente</p></div><div className="relative w-full sm:w-64"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"/><input value={marketSearch} onChange={e=>setMarketSearch(e.target.value)} placeholder="Buscar mercado o selección..." className="w-full h-10 rounded-lg border border-border bg-card pl-9 pr-3 text-sm outline-none focus:border-primary"/></div></div>
        {String(data.sport?.slug ?? data.sport?.name ?? "").toLowerCase().includes("fut") && <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Grupos de mercados">
          <button onClick={() => setMarketGroupFilter("all")} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border",marketGroupFilter==="all"?"bg-primary text-primary-foreground border-primary":"bg-card border-border text-muted-foreground")}>Todos los grupos</button>
          {marketGroups.map(group=><button key={group.id} onClick={()=>setMarketGroupFilter(group.id)} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border",marketGroupFilter===group.id?"bg-primary text-primary-foreground border-primary":"bg-card border-border text-muted-foreground")}>{group.label}</button>)}
        </div>}
        <div className="flex gap-2 overflow-x-auto pb-1">{categories.map(category=><button key={category} onClick={()=>setMarketFilter(category)} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold border transition-colors",marketFilter===category?"bg-primary text-primary-foreground border-primary":"bg-card border-border text-muted-foreground hover:text-foreground")}>{category}</button>)}</div>
        {visibleMarkets.length ? <div className="space-y-3">{visibleMarkets.map((market:any)=><article key={market.id} className="rounded-xl border border-border bg-card overflow-hidden"><div className="px-4 py-3 border-b border-border bg-muted/30 flex items-center justify-between gap-2"><h3 className="font-bold text-sm">{market.name}</h3><span className="text-[10px] text-muted-foreground">{market.odds?.length ?? 0} opciones</span></div><div className={cn("grid gap-2 p-3",market.odds?.length===2?"grid-cols-2":market.odds?.length===3?"grid-cols-3":"grid-cols-2 sm:grid-cols-3")}>{market.odds?.map((odd:any)=><button key={odd.id} onClick={()=>choose(odd,market)} disabled={!odd.isActive || market.isLocked || Number(odd.value)<1.01} className={cn("min-h-16 flex flex-col items-center justify-center rounded-lg border px-2 py-2 transition-colors",!odd.isActive||market.isLocked||Number(odd.value)<1.01?"opacity-40 cursor-not-allowed bg-muted/30 border-border":selected(odd.id)?"bg-primary text-primary-foreground border-primary":"bg-muted/40 border-border hover:border-primary/60 hover:bg-primary/5")}><span className="text-xs text-muted-foreground text-center">{odd.label}</span><span className="font-black text-base tabular-nums mt-1">{Number(odd.value).toFixed(2)}</span></button>)}</div>{market.isLocked&&<p className="text-center text-xs text-muted-foreground pb-3">Mercado temporalmente cerrado</p>}</article>)}</div> : <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No hay mercados que coincidan con tu búsqueda.</div>}
      </section>
      <div className="rounded-lg bg-muted/40 border border-border p-3 text-xs text-muted-foreground">Las cuotas pueden cambiar antes de confirmar la apuesta. El cupón mostrará cualquier variación para que puedas revisarla.</div>
    </main>
  </Layout>;
}
