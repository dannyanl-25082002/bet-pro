import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import AdminLayout from "./layout";

type SportCode = "football" | "basketball" | "tennis";
type League = { id: number; name: string; isActive: boolean };
type Match = {
  externalId: string; home: string; away: string; startsAt: string | null;
  status: string; statusText: string; homeScore: number | null; awayScore: number | null;
  competition: string | null; homeLogo: string | null; awayLogo: string | null;
};
type Discovery = {
  matches: Match[];
  competitions: Array<{ name: string; selected: boolean; league: League | null }>;
  selectedLeagues: League[];
  attribution: { text: string; url: string };
};
const api = {
  get: <T,>(path: string) => customFetch<T>(path),
  send: <T,>(path: string, body: unknown) => customFetch<T>(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }),
};
const SPORTS: Array<{ code: SportCode; label: string }> = [
  { code: "football", label: "Fútbol" },
  { code: "basketball", label: "Baloncesto" },
  { code: "tennis", label: "Tenis" },
];
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const errorMessage = (error: any) => error?.data?.error ?? error?.message ?? "No se pudo completar la operación";

export default function AdminImportEvents() {
  const [sport, setSport] = useState<SportCode>("football");
  const [leagueId, setLeagueId] = useState("");
  const queryClient = useQueryClient();
  const queryKey = ["sportscore-admin-discovery", sport];
  const discovery = useQuery({
    queryKey,
    queryFn: () => api.get<Discovery>(`/api/providers/sportscore/admin/matches?sport=${sport}`),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const importMatch = useMutation({
    mutationFn: (input: { externalId: string; leagueId: number }) => api.send("/api/providers/sportscore/admin/import", { sport, ...input }),
    onSuccess: (result: any) => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      window.alert(result?.message ?? "Partido importado como borrador.");
    },
  });
  const syncMatches = useMutation({
    mutationFn: () => api.send<any>("/api/providers/sportscore/admin/sync", { sport }),
    onSuccess: (result: any) => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      window.alert(result?.message ?? ("Partidos actualizados: " + (result?.updated ?? 0)));
    },
  });
  const selectedLeagues = discovery.data?.selectedLeagues ?? [];
  const activeLeagueId = leagueId && selectedLeagues.some(item => String(item.id) === leagueId)
    ? leagueId : "";
  const selectedLeague = selectedLeagues.find(item => String(item.id) === activeLeagueId);
  const eligibleMatches = (discovery.data?.matches ?? []).filter(match =>
    Boolean(match.competition && selectedLeague && normalize(match.competition) === normalize(selectedLeague.name)
      && match.startsAt && (match.status === "live" || (match.status === "upcoming" && Date.parse(match.startsAt) >= Date.now()))),
  ).sort((a, b) => Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? ""));
  const todayKey = new Date().toLocaleDateString("en-CA");
  const todayMatches = eligibleMatches.filter(match => match.startsAt && new Date(match.startsAt).toLocaleDateString("en-CA") === todayKey);
  const upcomingMatches = eligibleMatches.filter(match => match.startsAt && new Date(match.startsAt).toLocaleDateString("en-CA") !== todayKey);
  const renderMatch = (match: Match) => {
    const pending = importMatch.isPending && importMatch.variables?.externalId === match.externalId;
    return (
      <article key={match.externalId} className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {match.homeLogo && <img src={match.homeLogo} alt="" className="h-5 w-5 object-contain" />}
            <span>{match.home}</span><span className="text-muted-foreground">vs</span><span>{match.away}</span>
            {match.awayLogo && <img src={match.awayLogo} alt="" className="h-5 w-5 object-contain" />}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{match.competition} · {match.startsAt ? new Date(match.startsAt).toLocaleString("es-CU") : "Fecha no disponible"} · {match.statusText}</p>
          {match.homeScore !== null && match.awayScore !== null && <p className="mt-1 text-xs font-mono">Marcador informativo: {match.homeScore} - {match.awayScore}</p>}
        </div>
        <Button size="sm" disabled={!selectedLeague || importMatch.isPending || !match.startsAt} onClick={() => selectedLeague && importMatch.mutate({ externalId: match.externalId, leagueId: selectedLeague.id })}>
          {pending ? "Importando..." : "Importar partido"}
        </Button>
      </article>
    );
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <h1 className="text-2xl font-black">Importar partidos</h1>
          <p className="mt-1 text-sm text-muted-foreground">Las competiciones se administran en Eventos. Aquí eliges una de las competiciones activadas y seleccionas qué partidos importar.</p>
        </header>
        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Deporte</span>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3" value={sport} onChange={event => { setSport(event.target.value as SportCode); setLeagueId(""); }}>
                {SPORTS.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">Competición seleccionada en Eventos</span>
              <select className="h-10 w-full rounded-md border border-input bg-background px-3" value={activeLeagueId} onChange={event => setLeagueId(event.target.value)} disabled={discovery.isLoading || selectedLeagues.length === 0}>
                <option value="">Selecciona una competición...</option>
                {selectedLeagues.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>SportScore · Actualización automática cada 60 segundos</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => discovery.refetch()}>Actualizar partidos</Button>
              <Button size="sm" variant="outline" onClick={() => syncMatches.mutate()} disabled={syncMatches.isPending || selectedLeagues.length === 0}>{syncMatches.isPending ? "Sincronizando..." : "Actualizar eventos importados"}</Button>
            </div>
          </div>
          {discovery.data?.attribution && <a href={discovery.data.attribution.url} target="_blank" rel="noreferrer" className="text-xs underline">{discovery.data.attribution.text}</a>}
          {discovery.isLoading && <p className="text-sm text-muted-foreground">Cargando competiciones y partidos...</p>}
          {discovery.isError && <div className="text-sm text-destructive">{errorMessage(discovery.error)} <Button size="sm" variant="outline" onClick={() => discovery.refetch()}>Reintentar</Button></div>}
          {!discovery.isLoading && selectedLeagues.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">No tienes competiciones activas para este deporte. Actívalas primero en Eventos.</p>}
        </section>
        {selectedLeague && (
          <section className="rounded-xl border border-border bg-card p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div><h2 className="font-bold text-lg">{selectedLeague.name}</h2><p className="text-xs text-muted-foreground">{eligibleMatches.length} partidos disponibles en el calendario consultado.</p></div>
              <span className="rounded-full bg-primary/10 px-2 py-1 text-xs">Competición activa</span>
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-sm">Hoy · {todayMatches.length}</h3>
              {todayMatches.length ? todayMatches.map(renderMatch) : <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-3">No hay partidos programados para hoy en esta competición.</p>}
            </div>
            <div className="space-y-2">
              <h3 className="font-semibold text-sm">Próximos días · {upcomingMatches.length}</h3>
              {upcomingMatches.length ? upcomingMatches.map(renderMatch) : <p className="text-sm text-muted-foreground rounded-lg border border-dashed p-3">No hay otros partidos próximos disponibles en el feed actual.</p>}
            </div>
            {importMatch.isError && <p className="text-sm text-destructive">{errorMessage(importMatch.error)}</p>}
            {syncMatches.isError && <p className="text-sm text-destructive">{errorMessage(syncMatches.error)}</p>}
          </section>
        )}
        <aside className="rounded-xl border border-border bg-muted/30 p-4 text-sm space-y-1">
          <h3 className="font-semibold">Importación y publicación</h3>
          <p>Cada partido importado se crea como borrador privado. No aparece en el catálogo público hasta que tenga mercados activos, cuotas válidas y sea habilitado por administración.</p>
          <p>Las cuotas se configuran manualmente desde <a href="/admin/events" className="underline">Eventos</a>. Esta pantalla solo selecciona e importa partidos de competiciones activadas.</p>
          <p className="text-xs text-muted-foreground">La cantidad de fechas futuras depende del calendario que entregue SportScore; la pantalla muestra todos los encuentros disponibles en esa respuesta sin inventar partidos.</p>
        </aside>
      </div>
    </AdminLayout>
  );
}
