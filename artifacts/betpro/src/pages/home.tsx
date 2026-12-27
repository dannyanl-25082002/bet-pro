import { Link } from "wouter";
import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import { useGetFeaturedEvents, useGetLiveEvents, useGetEvents, useGetSports, useGetMarkets } from "@workspace/api-client-react";
import { Zap, TrendingUp, ChevronRight } from "lucide-react";
import ErrorState from "@/components/error-state";

// Refresco automático de la portada (se pausa con la pestaña en segundo plano).
const LIVE_REFRESH = { query: { refetchInterval: 30000 } as any };

export default function HomePage() {
  const { data: featuredEvents, isLoading: loadingFeatured, isError: featuredError, refetch: refetchFeatured } = useGetFeaturedEvents(LIVE_REFRESH);
  const { data: liveData } = useGetLiveEvents(LIVE_REFRESH);
  const { data: upcomingData } = useGetEvents({ status: "upcoming", limit: 10 }, LIVE_REFRESH);
  const { data: sports } = useGetSports();
  const { data: markets } = useGetMarkets({ eventId: undefined }, LIVE_REFRESH);

  const liveEvents = Array.isArray(liveData) ? liveData : [];
  const upcomingEvents = (upcomingData as any)?.data ?? [];
  const featured = Array.isArray(featuredEvents) ? featuredEvents : [];

  const getEventMarkets = (eventId: number) => {
    const allMarkets = Array.isArray(markets) ? markets : [];
    return allMarkets.filter((m: any) => m.eventId === eventId);
  };

  const eventSportIds = new Set([...liveEvents, ...upcomingEvents, ...featured].map((event: any) => event.sportId));
  const sportsList = Array.isArray(sports) ? sports.filter((s: any) => s.isActive && eventSportIds.has(s.id)) : [];

  return (
    <Layout>
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-8">
        {featuredError && !featuredEvents && <ErrorState message="No se pudieron cargar los eventos." onRetry={() => refetchFeatured()} />}
        {/* Hero / Live banner */}
        {liveEvents.length > 0 && (
          <div className="bg-gradient-to-r from-destructive/10 to-background border border-destructive/20 rounded-xl p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-destructive animate-pulse" />
                <span className="text-sm font-bold text-destructive uppercase tracking-wide">En Vivo ahora</span>
                <span className="bg-destructive/20 text-destructive text-xs font-bold px-2 py-0.5 rounded-full">{liveEvents.length}</span>
              </div>
              <Link href="/live"><span className="text-xs text-muted-foreground hover:text-foreground cursor-pointer flex items-center gap-1">Ver todos <ChevronRight className="w-3 h-3" /></span></Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {liveEvents.slice(0, 3).map(event => (
                <EventCard key={(event as any).id} event={event} markets={getEventMarkets((event as any).id)} />
              ))}
            </div>
          </div>
        )}

        {/* Sports quick nav */}
        <div>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Deportes</h2>
          <div className="flex gap-2 flex-wrap">
            {sportsList.length === 0 && <p className="text-sm text-muted-foreground">No hay deportes con partidos disponibles en este momento.</p>}
            {sportsList.map((sport: any) => (
              <Link key={sport.id} href={`/sports/${sport.slug}`}>
                <span className="flex items-center gap-1.5 px-3 py-1.5 bg-card border border-border rounded-lg text-sm cursor-pointer hover:border-primary/50 hover:bg-primary/5 transition-colors">
                  <span>{sport.icon}</span>
                  <span className="font-medium">{sport.name}</span>
                </span>
              </Link>
            ))}
          </div>
        </div>

        {/* Featured events */}
        {featured.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-primary" />
                <h2 className="text-base font-bold">Eventos Destacados</h2>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {featured.map(event => (
                <EventCard key={(event as any).id} event={event} markets={getEventMarkets((event as any).id)} />
              ))}
            </div>
          </div>
        )}

        {/* Upcoming events */}
        {upcomingEvents.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-primary" />
                <h2 className="text-base font-bold">Proximos Eventos</h2>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {upcomingEvents.map((event: any) => (
                <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} compact />
              ))}
            </div>
          </div>
        )}

        {loadingFeatured && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="bg-card border border-border rounded-lg h-40 animate-pulse" />
            ))}
          </div>
        )}
      </div>
    </Layout>
  );
}
