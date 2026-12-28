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
  const queryClient = useQueryClient();
  const queryKey = ["sportscore-admin-discovery", sport];
  const discovery = useQuery({
    queryKey,
    queryFn: () => api.get<Discovery>(`/api/providers/sportscore/admin/matches?sport=${sport}`),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const selectLeague = useMutation({
    mutationFn: (input: { name: string; selected: boolean }) => api.send("/api/providers/sportscore/admin/leagues", { sport, ...input }),
    onSuccess: refresh,
  });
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
  const selectedByName = useMemo(() => new Map<string, League>(
    (discovery.data?.selectedLeagues ?? []).map(league => [normalize(league.name), league] as const),
  ), [discovery.data?.selectedLeagues]);
  const eligibleMatches = (discovery.data?.matches ?? []).filter(match =>
    Boolean(
      match.competition &&
      selectedByName.has(normalize(match.competition)) &&
      match.startsAt &&
      (match.status === "live" || (match.status === "upcoming" && Date.parse(match.startsAt) >= Date.now())),
    ),
  );

  return (
    <AdminLayout>
      <div className="mx-auto max-w-6xl space-y-6">
        <header>
          <h1 className="text-2xl font-black">Importar partidos</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Selecciona primero las ligas que BetPro utilizará. Solo los partidos de esas ligas podrán importarse.
          </p>
        </header>

        <section className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-bold">1. Fuente y deporte</h2>
              <p className="text-xs text-muted-foreground">Partidos y marcadores informativos de SportScore.</p>
            </div>
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={sport} onChange={event => setSport(event.target.value as SportCode)}>
              {SPORTS.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
            </select>
          </div>
          <div className="text-xs text-muted-foreground">
            {discovery.data?.attribution && <a href={discovery.data.attribution.url} target="_blank" rel="noreferrer" className="underline">{discovery.data.attribution.text}</a>}
            <span className="ml-2">· Actualización automática cada 60 segundos</span>
          </div>
          {discovery.isLoading ? <p className="text-sm text-muted-foreground">Consultando competiciones y partidos...</p> : null}
          {discovery.isError ? (
            <div className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
              {errorMessage(discovery.error)}
              <Button className="ml-3" size="sm" variant="outline" onClick={() => discovery.refetch()}>Reintentar</Button>
            </div>
          ) : null}
        </section>

        {!discovery.isLoading && discovery.data && (
          <>
            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div>
                <h2 className="font-bold">2. Seleccionar ligas y competiciones</h2>
                <p className="text-xs text-muted-foreground">Las ligas desmarcadas no permiten importar ninguno de sus partidos.</p>
              </div>
              {discovery.data.competitions.length === 0 ? (
                <p className="text-sm text-muted-foreground">SportScore no devolvió competiciones identificables para este deporte.</p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {discovery.data.competitions.map(competition => (
                    <label key={competition.name} className="flex items-center gap-3 rounded-lg border border-border p-3 text-sm">
                      <input
                        type="checkbox"
                        checked={competition.selected}
                        disabled={selectLeague.isPending}
                        onChange={event => selectLeague.mutate({ name: competition.name, selected: event.target.checked })}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{competition.name}</span>
                        <span className="block text-xs text-muted-foreground">{competition.selected ? "Seleccionada para BetPro" : "No se importarán sus partidos"}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {selectLeague.isError && <p className="text-sm text-destructive">{errorMessage(selectLeague.error)}</p>}
              <p className="text-xs text-muted-foreground">Ligas seleccionadas: {discovery.data.selectedLeagues.length}</p>
            </section>

            <section className="rounded-xl border border-border bg-card p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-bold">3. Partidos importables</h2>
                  <p className="text-xs text-muted-foreground">Solo aparecen aquí partidos de ligas seleccionadas.</p>
                </div>
                <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => discovery.refetch()}>Actualizar partidos disponibles</Button><Button size="sm" onClick={() => syncMatches.mutate()} disabled={syncMatches.isPending || discovery.isLoading}>{syncMatches.isPending ? "Actualizando marcadores..." : "Actualizar eventos importados"}</Button></div>
              </div>
              {eligibleMatches.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground">
                  No hay partidos de ligas seleccionadas. Activa una competición en el paso anterior.
                </p>
              ) : eligibleMatches.map(match => {
                const league = match.competition ? selectedByName.get(normalize(match.competition)) : undefined;
                const pending = importMatch.isPending && importMatch.variables?.externalId === match.externalId;
                return (
                  <article key={match.externalId} className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-sm font-semibold">
                        {match.homeLogo && <img src={match.homeLogo} alt="" className="h-5 w-5 object-contain" />}
                        <span>{match.home}</span>
                        <span className="text-muted-foreground">vs</span>
                        <span>{match.away}</span>
                        {match.awayLogo && <img src={match.awayLogo} alt="" className="h-5 w-5 object-contain" />}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{match.competition} · {match.startsAt ? new Date(match.startsAt).toLocaleString("es-CU") : "Fecha no disponible"} · {match.statusText}</p>
                      {match.homeScore !== null && match.awayScore !== null && <p className="mt-1 text-xs font-mono">Marcador informativo: {match.homeScore} - {match.awayScore}</p>}
                    </div>
                    <Button
                      size="sm"
                      disabled={!league || importMatch.isPending || !match.startsAt}
                      onClick={() => league && importMatch.mutate({ externalId: match.externalId, leagueId: league.id })}
                    >
                      {pending ? "Importando..." : "Importar partido"}
                    </Button>
                  </article>
                );
              })}
              {importMatch.isError && <p className="text-sm text-destructive">{errorMessage(importMatch.error)}</p>}
              {syncMatches.isError && <p className="text-sm text-destructive">{errorMessage(syncMatches.error)}</p>}
            </section>
          </>
        )}

        <aside className="rounded-xl border border-border bg-muted/30 p-4 text-sm space-y-1">
          <h3 className="font-semibold">4. Configurar y publicar</h3>
          <p>Los partidos importados quedan como borradores administrativos. No aparecen en el catálogo hasta que tengan al menos un mercado activo, cuotas válidas y no estén bloqueados.</p>
          <p>Las cuotas se configuran manualmente desde <a href="/admin/events" className="underline">Gestión de eventos</a>. La importación nunca crea cuotas ni liquida apuestas.</p>
        </aside>
      </div>
    </AdminLayout>
  );
}
