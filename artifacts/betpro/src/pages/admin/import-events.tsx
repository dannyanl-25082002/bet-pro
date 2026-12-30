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
const formatDate = (value: string | null) => value
  ? new Date(value).toLocaleString("es-CU", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "Fecha no disponible";

function TeamMark({ name, logo }: { name: string; logo: string | null }) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? "").join("").toUpperCase() || "?";
  return (
    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted/60 sm:h-14 sm:w-14">
      {logo && !imageFailed ? <img src={logo} alt={`Escudo de ${name}`} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain p-1.5" onError={() => setImageFailed(true)} /> : <span className="text-xs font-bold tracking-wide text-muted-foreground">{initials}</span>}
    </div>
  );
}

export default function AdminImportEvents() {
  const [sport, setSport] = useState<SportCode>("football");
  const [leagueId, setLeagueId] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "live" | "upcoming">("all");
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
      window.alert(result?.message ?? "Partido importado como borrador privado.");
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
  const activeLeagueId = leagueId && selectedLeagues.some(item => String(item.id) === leagueId) ? leagueId : "";
  const selectedLeague = selectedLeagues.find(item => String(item.id) === activeLeagueId);
  const eligibleMatches = useMemo(() => (discovery.data?.matches ?? []).filter(match =>
    Boolean(match.competition && selectedLeague && normalize(match.competition) === normalize(selectedLeague.name)
      && match.startsAt && (match.status === "live" || (match.status === "upcoming" && Date.parse(match.startsAt) >= Date.now()))),
  ).sort((a, b) => Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? "")), [discovery.data?.matches, selectedLeague]);
  const visibleMatches = useMemo(() => eligibleMatches.filter(match => {
    const matchesSearch = !search || normalize(`${match.home} ${match.away} ${match.competition ?? ""}`).includes(normalize(search));
    return matchesSearch && (statusFilter === "all" || match.status === statusFilter);
  }), [eligibleMatches, search, statusFilter]);
  const liveCount = eligibleMatches.filter(match => match.status === "live").length;
  const upcomingCount = eligibleMatches.length - liveCount;
  const todayKey = new Date().toLocaleDateString("en-CA");
  const todayMatches = visibleMatches.filter(match => match.startsAt && new Date(match.startsAt).toLocaleDateString("en-CA") === todayKey);
  const upcomingMatches = visibleMatches.filter(match => match.startsAt && new Date(match.startsAt).toLocaleDateString("en-CA") !== todayKey);
  const renderMatch = (match: Match) => {
    const pending = importMatch.isPending && importMatch.variables?.externalId === match.externalId;
    const isLive = match.status === "live";
    return (
      <article key={match.externalId} className="group rounded-2xl border border-border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/10 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">{match.competition}</span>
          {isLive ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> EN VIVO
            </span>
          ) : <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">PRÓXIMO</span>}
        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
          <div className="flex min-w-0 flex-col items-center gap-2 text-center">
            <TeamMark name={match.home} logo={match.homeLogo} />
            <span className="line-clamp-2 text-xs font-semibold leading-snug sm:text-sm">{match.home}</span>
          </div>
          <div className="flex min-w-[54px] flex-col items-center gap-1">
            {match.homeScore !== null && match.awayScore !== null ? (
              <span className="font-mono text-xl font-bold tabular-nums sm:text-2xl">{match.homeScore} : {match.awayScore}</span>
            ) : <span className="text-sm font-semibold text-muted-foreground">VS</span>}
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{isLive ? "Marcador" : "Partido"}</span>
          </div>
          <div className="flex min-w-0 flex-col items-center gap-2 text-center">
            <TeamMark name={match.away} logo={match.awayLogo} />
            <span className="line-clamp-2 text-xs font-semibold leading-snug sm:text-sm">{match.away}</span>
          </div>
        </div>
        <div className="mt-4 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">{formatDate(match.startsAt)}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{match.statusText || (isLive ? "Encuentro en curso" : "Pendiente de comenzar")}</p>
          </div>
          <Button size="sm" className="w-full sm:w-auto" disabled={!selectedLeague || importMatch.isPending || !match.startsAt} onClick={() => selectedLeague && importMatch.mutate({ externalId: match.externalId, leagueId: selectedLeague.id })}>
            {pending ? "Importando..." : "Importar como borrador"}
          </Button>
        </div>
      </article>
    );
  };

  return (
    <AdminLayout>
      <div className="mx-auto max-w-7xl space-y-6 pb-8">
        <header className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
            <span>Administración</span><span className="text-border">/</span><span className="text-primary">Importación de eventos</span>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Importar partidos</h1>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Explora el calendario de tus competiciones activas y selecciona los encuentros que quieres incorporar a BetPro.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => discovery.refetch()} disabled={discovery.isFetching}>
                {discovery.isFetching ? "Actualizando..." : "Actualizar feed"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => syncMatches.mutate()} disabled={syncMatches.isPending || selectedLeagues.length === 0}>
                {syncMatches.isPending ? "Sincronizando..." : "Sincronizar importados"}
              </Button>
            </div>
          </div>
        </header>

        <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div><h2 className="text-sm font-semibold">Origen de los partidos</h2><p className="mt-0.5 text-xs text-muted-foreground">Selecciona el deporte y una competición previamente activada.</p></div>
            <span className="hidden rounded-full bg-muted px-3 py-1 text-[11px] text-muted-foreground sm:inline-flex">Actualización automática · 60 s</span>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">DEPORTE</span>
              <select className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" value={sport} onChange={event => { setSport(event.target.value as SportCode); setLeagueId(""); }}>
                {SPORTS.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="text-xs font-medium text-muted-foreground">COMPETICIÓN ACTIVA</span>
              <select className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15" value={activeLeagueId} onChange={event => setLeagueId(event.target.value)} disabled={discovery.isLoading || selectedLeagues.length === 0}>
                <option value="">Selecciona una competición...</option>
                {selectedLeagues.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          </div>
          {discovery.data?.attribution && <a href={discovery.data.attribution.url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[11px] text-muted-foreground underline underline-offset-4">{discovery.data.attribution.text}</a>}
          {discovery.isLoading && <p className="mt-4 text-sm text-muted-foreground">Cargando calendario...</p>}
          {discovery.isError && <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-destructive"><span>{errorMessage(discovery.error)}</span><Button size="sm" variant="outline" onClick={() => discovery.refetch()}>Reintentar</Button></div>}
          {!discovery.isLoading && selectedLeagues.length === 0 && <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No hay competiciones activas para este deporte. Actívalas primero desde la sección Eventos.</p>}
        </section>

        {selectedLeague && (
          <>
            <section className="grid grid-cols-3 gap-2 sm:gap-3">
              <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">Disponibles</p><p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{eligibleMatches.length}</p></div>
              <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">En vivo</p><p className="mt-1 text-xl font-bold tabular-nums text-red-600 sm:text-2xl">{liveCount}</p></div>
              <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">Próximos</p><p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{upcomingCount}</p></div>
            </section>
            <section className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div><h2 className="text-lg font-semibold tracking-tight">{selectedLeague.name}</h2><p className="text-xs text-muted-foreground">Partidos encontrados en el calendario del proveedor.</p></div>
                <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar equipo..." aria-label="Buscar equipo" className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15 sm:max-w-xs" />
              </div>
              <div className="flex flex-wrap gap-2">
                {([{ value: "all", label: `Todos · ${eligibleMatches.length}` }, { value: "live", label: `En vivo · ${liveCount}` }, { value: "upcoming", label: `Próximos · ${upcomingCount}` }] as const).map(item => (
                  <button key={item.value} type="button" onClick={() => setStatusFilter(item.value)} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${statusFilter === item.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground hover:bg-muted"}`}>{item.label}</button>
                ))}
              </div>
              {todayMatches.length > 0 && <div className="space-y-3"><div className="flex items-center gap-2"><h3 className="text-sm font-semibold">Hoy</h3><span className="text-xs text-muted-foreground">{todayMatches.length} partidos</span></div><div className="grid gap-3 lg:grid-cols-2">{todayMatches.map(renderMatch)}</div></div>}
              {upcomingMatches.length > 0 && <div className="space-y-3"><div className="flex items-center gap-2"><h3 className="text-sm font-semibold">Próximos días</h3><span className="text-xs text-muted-foreground">{upcomingMatches.length} partidos</span></div><div className="grid gap-3 lg:grid-cols-2">{upcomingMatches.map(renderMatch)}</div></div>}
              {visibleMatches.length === 0 && <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center"><p className="text-sm font-medium">No hay partidos para mostrar</p><p className="mt-1 text-xs text-muted-foreground">Prueba otro filtro o actualiza el calendario del proveedor.</p></div>}
              {importMatch.isError && <p className="text-sm text-destructive">{errorMessage(importMatch.error)}</p>}
              {syncMatches.isError && <p className="text-sm text-destructive">{errorMessage(syncMatches.error)}</p>}
            </section>
          </>
        )}

        <aside className="rounded-2xl border border-border bg-muted/30 p-4 sm:p-5">
          <h3 className="text-sm font-semibold">Cómo funciona la importación</h3>
          <div className="mt-3 grid gap-3 text-xs leading-relaxed text-muted-foreground md:grid-cols-3">
            <p><strong className="mb-1 block text-foreground">1. Selección</strong>Solo se muestran partidos de competiciones activadas por administración.</p>
            <p><strong className="mb-1 block text-foreground">2. Borrador privado</strong>Importar no publica el encuentro ni activa apuestas automáticamente.</p>
            <p><strong className="mb-1 block text-foreground">3. Publicación manual</strong>Configura mercados y cuotas válidas y habilita el evento desde <a href="/admin/events" className="underline underline-offset-2">Eventos</a>.</p>
          </div>
          <p className="mt-3 border-t border-border pt-3 text-[11px] text-muted-foreground">Los escudos se muestran cuando el proveedor incluye una URL de imagen. Si no está disponible, se utiliza un distintivo con las iniciales del equipo. El calendario y su horizonte dependen de los datos recibidos; no se generan partidos ficticios.</p>
        </aside>
      </div>
    </AdminLayout>
  );
}
