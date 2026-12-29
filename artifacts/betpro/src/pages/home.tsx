import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import SportScoreAttribution from "@/components/sportscore-attribution";
import { useGetFeaturedEvents, useGetLiveEvents, useGetEvents, useGetSports, useGetMarkets, customFetch } from "@workspace/api-client-react";
import { Zap, TrendingUp, ChevronRight } from "lucide-react";
import ErrorState from "@/components/error-state";
import DailyCombo from "@/components/daily-combo";
import { useLiveSocket } from "@/lib/use-live-socket";

// Refresco automático de la portada (se pausa con la pestaña en segundo plano).
const LIVE_REFRESH = { query: { refetchInterval: 30000 } as any };
const EXTERNAL_SPORTS = [
  { code: "football", slug: "futbol", label: "Fútbol" },
  { code: "basketball", slug: "baloncesto", label: "Baloncesto" },
  { code: "tennis", slug: "tenis", label: "Tenis" },
] as const;

interface SportScoreFeed {
  data: Array<{
    externalId: string;
    home: string;
    away: string;
    homeScore: number | null;
    awayScore: number | null;
    status: string;
    statusText: string;
    startsAt: string | null;
    competition: string | null;
  }>;
  warning?: string;
}

export default function HomePage() {\n  useLiveSocket();
  const { data: featuredEvents, isLoading: loadingFeatured, isError: featuredError, refetch: refetchFeatured } = useGetFeaturedEvents(LIVE_REFRESH);
  const { data: liveData } = useGetLiveEvents(LIVE_REFRESH);
  const { data: upcomingData } = useGetEvents({ status: "upcoming", limit: 10 }, LIVE_REFRESH);
  const { data: sports } = useGetSports();
  const { data: markets } = useGetMarkets({ eventId: undefined }, LIVE_REFRESH);

  const footballFeed = useQuery({
    queryKey: ["sportscore-matches", "football"],
    queryFn: () => customFetch<SportScoreFeed>("/api/providers/sportscore/matches?sport=football&limit=6"),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  const basketballFeed = useQuery({
    queryKey: ["sportscore-matches", "basketball"],
    queryFn: () => customFetch<SportScoreFeed>("/api/providers/sportscore/matches?sport=basketball&limit=6"),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });
  const tennisFeed = useQuery({
    queryKey: ["sportscore-matches", "tennis"],
    queryFn: () => customFetch<SportScoreFeed>("/api/providers/sportscore/matches?sport=tennis&limit=6"),
    staleTime: 60000,
    refetchInterval: 60000,
    retry: false,
  });

  const liveEvents = Array.isArray(liveData) ? liveData : [];
  const upcomingEvents = (upcomingData as any)?.data ?? [];
  const featured = Array.isArray(featuredEvents) ? featuredEvents : [];
  const getEventMarkets = (eventId: number) => {
    const allMarkets = Array.isArray(markets) ? markets : [];
    return allMarkets.filter((m: any) => m.eventId === eventId);
  };

  // Los deportes activos deben seguir visibles aunque todavía no existan eventos propios.
  const sportsList = Array.isArray(sports) ? sports.filter((s: any) => s.isActive) : [];
  const externalFeeds = [
    { ...EXTERNAL_SPORTS[0], query: footballFeed },
    { ...EXTERNAL_SPORTS[1], query: basketballFeed },
    { ...EXTERNAL_SPORTS[2], query: tennisFeed },
  ];

  return (
    <Layout>
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-8">\n        <DailyCombo />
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

        {/* Sports quick nav: no depende de que existan eventos internos */}
        <div>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Deportes</h2>
          <div className="flex gap-2 flex-wrap">
            {sportsList.length === 0 && <p className="text-sm text-muted-foreground">No hay deportes habilitados en este momento.</p>}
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

        {/* Resultados externos informativos; nunca se convierten en eventos o mercados de apuestas */}
        <section className="space-y-4" aria-label="Marcadores externos">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">Próximos partidos y en vivo</h2>
              <p className="text-xs text-muted-foreground">Encuentros programados y en directo. Los resultados terminados no aparecen en esta sección.</p>
            </div>
            <SportScoreAttribution />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {externalFeeds.map(({ code, slug, label, query }) => {
              const matches = query.data?.data ?? [];
              return (
                <div key={code} className="rounded-xl border border-border bg-card p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-semibold">{label}</h3>
                    <Link href={`/sports/${slug}`}><span className="text-xs text-primary hover:underline">Ver deporte</span></Link>
                  </div>
                  {query.isLoading && <p className="text-xs text-muted-foreground">Consultando marcadores...</p>}
                  {query.isError && <p className="text-xs text-muted-foreground">Fuente externa no disponible ahora.</p>}
                  {!query.isLoading && !query.isError && matches.length === 0 && (
                    <p className="text-xs text-muted-foreground">No hay partidos próximos o en directo disponibles.</p>
                  )}
                  {matches.slice(0, 4).map(match => (
                    <article key={match.externalId} className="border-t border-border pt-2">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[10px] text-muted-foreground truncate">{match.competition ?? label}</span>
                        <span className={match.status === "live" ? "text-[10px] font-bold text-destructive" : "text-[10px] text-muted-foreground"}>
                          {match.status === "live" ? "EN VIVO" : "PRÓXIMO"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="min-w-0 truncate">{match.home}</span>
                        <span className="shrink-0 font-mono tabular-nums">
                          {match.homeScore === null || match.awayScore === null ? "vs" : `${match.homeScore} - ${match.awayScore}`}
                        </span>
                        <span className="min-w-0 truncate text-right">{match.away}</span>
                      </div>
                      {match.startsAt && <p className="mt-1 text-[10px] text-muted-foreground">{new Date(match.startsAt).toLocaleString("es-CU")}</p>}
                    </article>
                  ))}
                </div>
              );
            })}
          </div>
        </section>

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
