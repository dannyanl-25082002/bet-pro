import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import { useGetLiveEvents, useGetMarkets } from "@workspace/api-client-react";\nimport { useLiveSocket } from "@/lib/use-live-socket";

const LIVE_REFRESH = { query: { refetchInterval: 15_000, refetchIntervalInBackground: false, staleTime: 10_000 } } as any;
const MARKETS_REFRESH = { query: { refetchInterval: 30_000, refetchIntervalInBackground: false, staleTime: 15_000 } } as any;

export default function LivePage() {\n  useLiveSocket();
  const { data: liveEvents, isLoading, isFetching, dataUpdatedAt } = useGetLiveEvents(LIVE_REFRESH);
  const { data: markets } = useGetMarkets({}, MARKETS_REFRESH);

  const events = Array.isArray(liveEvents) ? liveEvents : [];
  const allMarkets = Array.isArray(markets) ? markets : [];
  const getEventMarkets = (id: number) => allMarkets.filter((m: any) => m.eventId === id);

  return (
    <Layout>
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        <div className="flex items-center gap-3">
          <span className="w-3 h-3 rounded-full bg-destructive animate-pulse" />
          <h1 className="text-2xl font-black">En Vivo</h1>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {isFetching ? "Actualizando..." : dataUpdatedAt ? `Actualizado ${new Date(dataUpdatedAt).toLocaleTimeString()}` : "Actualización automática cada 15 s"}
          </span>
          {events.length > 0 && (
            <span className="bg-destructive/20 text-destructive text-xs font-bold px-2 py-0.5 rounded-full">{events.length} activos</span>
          )}
        </div>

        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-40 animate-pulse" />)}
          </div>
        )}

        {!isLoading && events.length === 0 && (
          <div className="text-center py-20 text-muted-foreground">
            <span className="text-5xl block mb-4">📡</span>
            <p className="font-semibold text-lg">No hay eventos en vivo ahora</p>
            <p className="text-sm mt-2">Los partidos en vivo apareceran aqui cuando comiencen</p>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {events.map((event: any) => (
            <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} />
          ))}
        </div>
      </div>
    </Layout>
  );
}
