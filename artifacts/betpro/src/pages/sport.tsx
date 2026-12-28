import { useParams } from "wouter";
import { useQuery } from "@tanstack/react-query";
import Layout from "@/components/layout";
import EventCard from "@/components/event-card";
import SportScoreAttribution from "@/components/sportscore-attribution";
import { customFetch, useGetSports, useGetEvents, useGetLeagues, useGetMarkets } from "@workspace/api-client-react";
import ErrorState from "@/components/error-state";

const LIVE_REFRESH = { query: { refetchInterval: 30000 } as any };
const SPORT_SCORE_CODE: Record<string, "football" | "basketball" | "tennis"> = {
  futbol: "football",
  baloncesto: "basketball",
  tenis: "tennis",
};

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
  warning: string;
}

export default function SportPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;

  const { data: sports } = useGetSports();
  const sportsList = Array.isArray(sports) ? sports : [];
  const sport = sportsList.find((s: any) => s.slug === slug);
  const sportScoreCode = SPORT_SCORE_CODE[slug];

  const { data: eventsData, isLoading, isError, refetch } = useGetEvents({ sportId: sport?.id, limit: 30 }, LIVE_REFRESH);
  const { data: leaguesData } = useGetLeagues({ sportId: sport?.id });
  const { data: markets } = useGetMarkets({}, LIVE_REFRESH);
  const sportScore = useQuery({
    queryKey: ["sportscore-matches", sportScoreCode],
    queryFn: () => customFetch<SportScoreFeed>(`/api/providers/sportscore/matches?sport=${sportScoreCode}&limit=30`),
    enabled: Boolean(sportScoreCode),
    staleTime: 60_000,
    refetchInterval: 60_000,
    retry: false,
  });

  const events = (eventsData as any)?.data ?? [];
  const leagues = Array.isArray(leaguesData) ? leaguesData : [];
  const allMarkets = Array.isArray(markets) ? markets : [];
  const externalMatches = sportScore.data?.data ?? [];

  const getEventMarkets = (eventId: number) => allMarkets.filter((m: any) => m.eventId === eventId);
  const liveEvents = events.filter((e: any) => e.status === "live");
  const upcomingEvents = events.filter((e: any) => e.status === "upcoming");

  return (
    <Layout>
      <div className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {isError && !eventsData && <ErrorState message="No se pudieron cargar los eventos." onRetry={() => refetch()} />}
        <div className="flex items-center gap-3">
          <span className="text-4xl">{sport?.icon ?? "🏆"}</span>
          <div>
            <h1 className="text-2xl font-black">{sport?.name ?? slug}</h1>
            <p className="text-muted-foreground text-sm">{events.length} eventos disponibles</p>
          </div>
        </div>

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
              {liveEvents.map((event: any) => <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} />)}
            </div>
          </div>
        )}

        {upcomingEvents.length > 0 && (
          <div>
            <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Proximos</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {upcomingEvents.map((event: any) => <EventCard key={event.id} event={event} markets={getEventMarkets(event.id)} />)}
            </div>
          </div>
        )}

        {sportScoreCode && (
          <section className="space-y-3 border-t border-border pt-5" aria-label="Resultados informativos de SportScore">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-bold">Marcadores recientes y en vivo</h2>
                <p className="text-xs text-muted-foreground">Fuente externa informativa; no habilita apuestas ni liquidaciones.</p>
              </div>
              <SportScoreAttribution />
            </div>
            {sportScore.isLoading && <p className="text-sm text-muted-foreground">Consultando marcadores...</p>}
            {sportScore.isError && <p className="text-sm text-muted-foreground">La fuente externa no está disponible ahora mismo.</p>}
            {!sportScore.isLoading && !sportScore.isError && externalMatches.length === 0 && (
              <p className="text-sm text-muted-foreground">SportScore no devuelve partidos recientes para este deporte en este momento.</p>
            )}
            {externalMatches.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {externalMatches.map(match => (
                  <article key={match.externalId} className="rounded-lg border border-border bg-card p-3">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <span className="text-[10px] text-muted-foreground truncate">{match.competition ?? sport?.name}</span>
                      <span className={match.status === "live" ? "text-[10px] font-bold text-destructive" : "text-[10px] text-muted-foreground"}>
                        {match.status === "live" ? "EN VIVO" : match.statusText}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3 text-sm font-semibold">
                      <span className="min-w-0 truncate">{match.home}</span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {match.homeScore === null || match.awayScore === null ? "vs" : `${match.homeScore} - ${match.awayScore}`}
                      </span>
                      <span className="min-w-0 truncate text-right">{match.away}</span>
                    </div>
                    {match.startsAt && <p className="mt-2 text-[10px] text-muted-foreground">{new Date(match.startsAt).toLocaleString("es-CU")}</p>}
                  </article>
                ))}
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">{sportScore.data?.warning}</p>
          </section>
        )}

        {!isLoading && events.length === 0 && externalMatches.length === 0 && (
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
