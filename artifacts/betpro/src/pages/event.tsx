import { useEffect } from "react";
import { useParams } from "wouter";
import Layout from "@/components/layout";
import { useGetEvent } from "@workspace/api-client-react";
import { useBetSlip } from "@/lib/betslip";
import { cn } from "@/lib/utils";
import { Clock, Zap } from "lucide-react";
import ErrorState from "@/components/error-state";
import { useToast } from "@/hooks/use-toast";

export default function EventPage() {
  const params = useParams<{ id: string }>();
  const eventId = parseInt(params.id);

  // Las cuotas se refrescan solas cada 15 s mientras el evento esté abierto (se pausa con la pestaña en segundo plano).
  const { data: event, isLoading, isError, refetch } = useGetEvent(eventId, {
    query: {
      queryKey: ["event", eventId],
      enabled: !!eventId,
      refetchInterval: (query: any) => (["finished", "cancelled"].includes(query?.state?.data?.status) ? false : 15000),
    } as any,
  });
  const { addSelection, selections, updateOdds } = useBetSlip();
  const { toast } = useToast();

  // Si una cuota cambió mientras tenías la selección en el cupón, el cupón se actualiza y se avisa.
  useEffect(() => {
    if (!event) return;
    const changes: Array<{ oddsId: number; current: number }> = [];
    for (const market of (event as any).markets ?? []) {
      for (const odd of market.odds ?? []) {
        const inSlip = selections.find(s => s.oddsId === odd.id);
        if (inSlip && Math.abs(inSlip.oddsValue - odd.value) >= 0.005) changes.push({ oddsId: odd.id, current: odd.value });
      }
    }
    if (changes.length > 0) {
      updateOdds(changes);
      toast({ title: "Cuotas actualizadas", description: "Algunas cuotas de tu cupón cambiaron. Revísalas antes de apostar." });
    }
  }, [event]);

  if (isLoading) return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-4">
        {Array.from({ length: 3 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-32 animate-pulse" />)}
      </div>
    </Layout>
  );

  if (isError && !event) return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-10"><ErrorState message="No se pudo cargar el evento." onRetry={() => refetch()} /></div>
    </Layout>
  );

  if (!event) return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-16 text-center text-muted-foreground">Evento no encontrado</div>
    </Layout>
  );

  const eventData = event as any;
  const markets = eventData.markets ?? [];
  const homeTeam = eventData.homeTeam?.name ?? "Local";
  const awayTeam = eventData.awayTeam?.name ?? "Visitante";
  const isLive = eventData.status === "live";
  const eventName = `${homeTeam} vs ${awayTeam}`;

  const isSelected = (oddId: number) => selections.some(s => s.oddsId === oddId);

  const handleOddClick = (odd: any, market: any) => {
    addSelection({
      oddsId: odd.id,
      eventId: eventData.id,
      marketId: market.id,
      oddsValue: odd.value,
      oddsLabel: odd.label,
      marketName: market.name,
      eventName,
    } as any);
  };

  const formatTime = (d: string) => new Date(d).toLocaleString("es-CU", { weekday: "long", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        {/* Event header */}
        <div className="bg-card border border-border rounded-xl p-6">
          <div className="flex items-center gap-2 mb-4 text-xs text-muted-foreground">
            <span>{eventData.sport?.name}</span>
            <span>/</span>
            <span>{eventData.league?.name}</span>
            {isLive && <span className="ml-auto flex items-center gap-1 text-destructive font-bold"><span className="w-1.5 h-1.5 rounded-full bg-destructive animate-pulse" />EN VIVO</span>}
          </div>

          <div className="flex items-center justify-center gap-8">
            <div className="text-center flex-1">
              <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center text-2xl font-black text-primary mx-auto mb-2">
                {homeTeam[0]}
              </div>
              <p className="font-bold text-sm">{homeTeam}</p>
            </div>

            <div className="text-center">
              {isLive ? (
                <div className="text-4xl font-black text-primary">{eventData.homeScore} - {eventData.awayScore}</div>
              ) : (
                <div>
                  <p className="text-2xl font-black text-muted-foreground">vs</p>
                  <div className="flex items-center gap-1 mt-2 text-xs text-muted-foreground">
                    <Clock className="w-3 h-3" />
                    {formatTime(eventData.startTime)}
                  </div>
                </div>
              )}
            </div>

            <div className="text-center flex-1">
              <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center text-2xl font-black text-primary mx-auto mb-2">
                {awayTeam[0]}
              </div>
              <p className="font-bold text-sm">{awayTeam}</p>
            </div>
          </div>
        </div>

        {/* Markets */}
        <div className="space-y-4">
          <h2 className="text-base font-bold flex items-center gap-2"><Zap className="w-4 h-4 text-primary" />Mercados de Apuesta</h2>
          {markets.map((market: any) => (
            <div key={market.id} className="bg-card border border-border rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-border bg-muted/30">
                <h3 className="text-sm font-semibold">{market.name}</h3>
              </div>
              <div className={cn("grid gap-2 p-3", market.odds?.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
                {market.odds?.map((odd: any) => (
                  <button
                    key={odd.id}
                    onClick={() => handleOddClick(odd, market)}
                    disabled={!odd.isActive || market.isLocked}
                    className={cn(
                      "flex flex-col items-center py-2 px-3 rounded border text-sm transition-all",
                      !odd.isActive || market.isLocked
                        ? "opacity-40 cursor-not-allowed bg-muted/30 border-border"
                        : isSelected(odd.id)
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted/50 border-border hover:border-primary/60 hover:bg-muted"
                    )}
                  >
                    <span className="text-xs text-muted-foreground mb-1">{odd.label}</span>
                    <span className="font-bold text-base">{Number(odd.value).toFixed(2)}</span>
                  </button>
                ))}
              </div>
              {market.isLocked && <p className="text-center text-xs text-muted-foreground pb-2">Mercado temporalmente cerrado</p>}
            </div>
          ))}

          {markets.length === 0 && (
            <div className="text-center py-8 text-muted-foreground text-sm">No hay mercados disponibles para este evento</div>
          )}
        </div>
      </div>
    </Layout>
  );
}
