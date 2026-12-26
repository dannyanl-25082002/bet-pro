import { useParams } from "wouter";
import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import { useGetSports, useGetEvents, useGetLeagues, useGetMarkets } from "@workspace/api-client-react";
import ErrorState from "@/components/error-state";

const LIVE_REFRESH = { query: { refetchInterval: 30000 } as any };

export default function SportPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;

  const { data: sports } = useGetSports();
  const sportsList = Array.isArray(sports) ? sports : [];
  const sport = sportsList.find((s: any) => s.slug === slug);

  const { data: eventsData, isLoading, isError, refetch } = useGetEvents({ sportId: sport?.id, limit: 30 }, LIVE_REFRESH);
  const { data: leaguesData } = useGetLeagues({ sportId: sport?.id });
  const { data: markets } = useGetMarkets({}, LIVE_REFRESH);

  const events = (eventsData as any)?.data ?? [];
  const leagues = Array.isArray(leaguesData) ? leaguesData : [];
  const allMarkets = Array.isArray(markets) ? markets : [];

  const getEventMarkets = (eventId: number) => allMarkets.filter((m: any) => m.eventId === eventId);

  const liveEvents = events.filter((e: any) => e.status === "live");
  const upcomingEvents = events.filter((e: any) => e.status === "upcoming");

  return (
    <Layout>
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {isError && !eventsData && <ErrorState message="No se pudieron cargar los eventos." onRetry={() => refetch()} />}
        {/* Header */}
        <div className="flex items-center gap-3">
          <span className="text-4xl">{sport?.icon ?? "🏆"}</span>
          <div>
            <h1 className="text-2xl font-black">{sport?.name ?? slug}</h1>
            <p className="text-muted-foreground text-sm">{events.length} eventos disponibles</p>
          </div>
        </div>

        {/* Leagues quick filter */}
        {leagues.length > 0 && (
          <div className="flex gap-2 flex-wrap">
            {leagues.map((league: any) => (
              <span key={league.id} className="px-3 py-1 bg-card border border-border rounded-full text-xs font-medium text-muted-foreground">
                {league.name}
              </span>
            ))}
          </div>
        )}

        {isLoading && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-40 animate-pulse" />)}
          </div>
        )}

        {liveEvents.length > 0 && (
          <div>
            <h2 className="text-sm font-bold text-destructive uppercase tracking-wider mb-3 flex items-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-destructive animate-pulse" />En Vivo
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {liveEvents.map((event: any) => (
                <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} />
              ))}
            </div>
          </div>
        )}

        {upcomingEvents.length > 0 && (
          <div>
            <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Proximos</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {upcomingEvents.map((event: any) => (
                <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} />
              ))}
            </div>
          </div>
        )}

        {!isLoading && events.length === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <p className="text-4xl mb-3">{sport?.icon ?? "🏆"}</p>
            <p className="font-semibold">No hay eventos disponibles</p>
            <p className="text-sm mt-1">Vuelve mas tarde para ver los proximos partidos</p>
          </div>
        )}
      </div>
    </Layout>
  );
}
