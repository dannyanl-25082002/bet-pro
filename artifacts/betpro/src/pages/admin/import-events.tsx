import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import AdminLayout from "./layout";

type SportCode = "football" | "basketball" | "tennis";
type League = { id: number; name: string; isActive: boolean; sportScoreSlug: string | null };
type Match = {
  externalId: string; home: string; away: string; startsAt: string | null;
  status: string; statusText: string; homeScore: number | null; awayScore: number | null;
  competition: string | null; competitionSlug: string | null; homeLogo: string | null; awayLogo: string | null;
};
type Discovery = {
  matches: Match[];
  competitions: Array<{ name: string; selected: boolean; league: League | null }>;
  selectedLeagues: League[];
  attribution: { text: string; url: string };
};
type DateFilter = "all" | "today" | "week";
type ViewMode = "cards" | "list";
const api = {
  get: <T,>(path: string) => customFetch<T>(path),
  send: <T,>(path: string, body: unknown) => customFetch<T>(path, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }),
  patch: <T,>(path: string, body: unknown) => customFetch<T>(path, {
    method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }),
};
const SPORTS: Array<{ code: SportCode; label: string }> = [
  { code: "football", label: "Fútbol" }, { code: "basketball", label: "Baloncesto" }, { code: "tennis", label: "Tenis" },
];
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const errorMessage = (error: any) => error?.data?.error ?? error?.message ?? "No se pudo completar la operación";
const formatDate = (value: string | null) => value
  ? new Date(value).toLocaleString("es-CU", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "Fecha no disponible";
const dayKey = (value: Date) => [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");

function TeamMark({ name, logo }: { name: string; logo: string | null }) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0] ?? "").join("").toUpperCase() || "?";
  return <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-muted/60 sm:h-12 sm:w-12">
    {logo && !imageFailed ? <img src={logo} alt={`Escudo de ${name}`} loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-contain p-1.5" onError={() => setImageFailed(true)} /> : <span className="text-xs font-bold text-muted-foreground">{initials}</span>}
  </div>;
}

export default function AdminImportEvents() {
  const [sport, setSport] = useState<SportCode>("football");
  const [leagueId, setLeagueId] = useState("all");
  const [slugDraft, setSlugDraft] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "live" | "upcoming">("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("cards");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchPending, setBatchPending] = useState(false);
  const queryClient = useQueryClient();
  const queryKey = ["sportscore-admin-discovery", sport];
  const discovery = useQuery({
    queryKey, queryFn: () => api.get<Discovery>(`/api/providers/sportscore/admin/matches?sport=${sport}`),
    refetchInterval: 60_000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const importMatch = useMutation({
    mutationFn: (input: { externalId: string; leagueId: number }) => api.send<any>("/api/providers/sportscore/admin/import", { sport, ...input }),
    onSuccess: () => { refresh(); queryClient.invalidateQueries({ queryKey: ["admin-events"] }); },
  });
  const syncMatches = useMutation({
    mutationFn: () => api.send<any>("/api/providers/sportscore/admin/sync", { sport }),
    onSuccess: () => { refresh(); queryClient.invalidateQueries({ queryKey: ["admin-events"] }); },
  });
  const importSelectedFixtures = useMutation({
    mutationFn: () => api.send<any>("/api/events/admin/sportscore/sync", {}),
    onSuccess: (result) => {
      refresh();
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
      window.alert(`Importación completada: ${result.imported} nuevos, ${result.duplicates} duplicados, ${result.ignored} ignorados. Publicados: ${result.published ?? 0}.`);
    },
  });
  const selectedLeagues = discovery.data?.selectedLeagues ?? [];
  const activeLeague = selectedLeagues.find(item => String(item.id) === leagueId);
  const saveLeagueSlug = useMutation({
    mutationFn: (input: { id: number; sportScoreSlug: string | null }) => api.patch<League>(`/api/leagues/${input.id}`, { sportScoreSlug: input.sportScoreSlug }),
    onSuccess: () => { refresh(); queryClient.invalidateQueries({ queryKey: ["leagues"] }); },
  });
  const currentSlug = activeLeague?.sportScoreSlug ?? "";
  const eligibleMatches = useMemo(() => (discovery.data?.matches ?? []).filter(match => {
    const leagueAllowed = Boolean(match.competition && selectedLeagues.some(item => item.sportScoreSlug
      ? item.sportScoreSlug === match.competitionSlug
      : normalize(item.name) === normalize(match.competition ?? "")));
    const leagueMatches = leagueId === "all" || Boolean(activeLeague && (activeLeague.sportScoreSlug
      ? activeLeague.sportScoreSlug === match.competitionSlug
      : normalize(match.competition ?? "") === normalize(activeLeague.name)));
    const validStatus = match.status === "live" || (match.status === "upcoming" && Boolean(match.startsAt && Date.parse(match.startsAt) >= Date.now()));
    return leagueAllowed && leagueMatches && validStatus && Boolean(match.startsAt);
  }).sort((a, b) => {
    if (a.status === "live" && b.status !== "live") return -1;
    if (b.status === "live" && a.status !== "live") return 1;
    return Date.parse(a.startsAt ?? "") - Date.parse(b.startsAt ?? "");
  }), [discovery.data?.matches, selectedLeagues, leagueId, activeLeague]);
  const visibleMatches = useMemo(() => eligibleMatches.filter(match => {
    const matchesSearch = !search || normalize(`${match.home} ${match.away} ${match.competition ?? ""}`).includes(normalize(search));
    const matchesStatus = statusFilter === "all" || match.status === statusFilter;
    const date = match.startsAt ? new Date(match.startsAt) : null;
    const today = new Date();
    const matchesDate = dateFilter === "all" || (date && (dateFilter === "today"
      ? dayKey(date) === dayKey(today)
      : date.getTime() >= new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
        && date.getTime() < new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7).getTime()));
    return matchesSearch && matchesStatus && matchesDate;
  }), [eligibleMatches, search, statusFilter, dateFilter]);
  const liveCount = eligibleMatches.filter(match => match.status === "live").length;
  const upcomingCount = eligibleMatches.length - liveCount;
  const selectedMatches = eligibleMatches.filter(match => selectedIds.includes(match.externalId));
  const allVisibleSelected = visibleMatches.length > 0 && visibleMatches.every(match => selectedIds.includes(match.externalId));
  const leagueFor = (match: Match) => selectedLeagues.find(item => item.sportScoreSlug
    ? item.sportScoreSlug === match.competitionSlug
    : normalize(item.name) === normalize(match.competition ?? ""));
  const toggleSelected = (id: string) => setSelectedIds(prev => prev.includes(id) ? prev.filter(value => value !== id) : [...prev, id]);
  const selectVisible = () => setSelectedIds(prev => allVisibleSelected
    ? prev.filter(id => !visibleMatches.some(match => match.externalId === id))
    : [...new Set([...prev, ...visibleMatches.map(match => match.externalId)])]);
  const importOne = async (match: Match) => {
    const league = leagueFor(match);
    if (!league) throw new Error("La competición ya no está activa.");
    return api.send<any>("/api/providers/sportscore/admin/import", { sport, externalId: match.externalId, leagueId: league.id });
  };
  const importSelected = async () => {
    if (!selectedMatches.length || batchPending) return;
    setBatchPending(true);
    let succeeded = 0;
    const failures: string[] = [];
    for (const match of selectedMatches) {
      try { await importOne(match); succeeded += 1; }
      catch (error) { failures.push(`${match.home} vs ${match.away}: ${errorMessage(error)}`); }
    }
    setBatchPending(false);
    setSelectedIds([]);
    refresh();
    queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    window.alert(`Importación terminada: ${succeeded} correcto(s), ${failures.length} error(es).${failures.length ? "\n\n" + failures.slice(0, 5).join("\n") : ""}`);
  };
  const renderMatch = (match: Match) => {
    const pending = importMatch.isPending && importMatch.variables?.externalId === match.externalId;
    const isLive = match.status === "live";
    const selected = selectedIds.includes(match.externalId);
    return <article key={match.externalId} className={`group rounded-2xl border bg-card p-4 transition-colors hover:border-primary/40 ${selected ? "border-primary/60 ring-1 ring-primary/20" : "border-border"}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={selected} onChange={() => toggleSelected(match.externalId)} aria-label={`Seleccionar ${match.home} contra ${match.away}`} className="h-4 w-4 accent-primary" />
          <span className="truncate">{match.competition}</span>
        </label>
        {isLive ? <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-600 dark:text-red-400"><span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> EN VIVO</span>
          : <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">PRÓXIMO</span>}
      </div>
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
        <div className="flex min-w-0 flex-col items-center gap-2 text-center"><TeamMark name={match.home} logo={match.homeLogo} /><span className="line-clamp-2 text-xs font-semibold leading-snug sm:text-sm">{match.home}</span></div>
        <div className="flex min-w-[54px] flex-col items-center gap-1">
          {match.homeScore !== null && match.awayScore !== null ? <span className="font-mono text-xl font-bold tabular-nums sm:text-2xl">{match.homeScore} : {match.awayScore}</span> : <span className="text-sm font-semibold text-muted-foreground">VS</span>}
          <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{isLive ? "Marcador" : "Partido"}</span>
        </div>
        <div className="flex min-w-0 flex-col items-center gap-2 text-center"><TeamMark name={match.away} logo={match.awayLogo} /><span className="line-clamp-2 text-xs font-semibold leading-snug sm:text-sm">{match.away}</span></div>
      </div>
      <div className="mt-4 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0"><p className="text-xs font-medium text-foreground">{formatDate(match.startsAt)}</p><p className="mt-0.5 text-[11px] text-muted-foreground">{match.statusText || (isLive ? "Encuentro en curso" : "Pendiente de comenzar")}</p></div>
        <Button size="sm" className="w-full sm:w-auto" disabled={importMatch.isPending || batchPending} onClick={() => importMatch.mutate({ externalId: match.externalId, leagueId: leagueFor(match)?.id ?? 0 })}>
          {pending ? "Importando..." : "Importar como borrador"}
        </Button>
      </div>
    </article>;
  };

  return <AdminLayout>
    <div className="mx-auto max-w-7xl space-y-6 pb-8">
      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground"><span>Administración</span><span className="text-border">/</span><span className="text-primary">Importación de eventos</span></div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div><h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Centro de importación</h1><p className="mt-1 max-w-2xl text-sm text-muted-foreground">Consulta encuentros reales del proveedor y controla qué partidos incorporar a BetPro.</p></div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => discovery.refetch()} disabled={discovery.isFetching}>{discovery.isFetching ? "Actualizando..." : "Actualizar feed"}</Button>
            <Button size="sm" variant="outline" onClick={() => syncMatches.mutate()} disabled={syncMatches.isPending || selectedLeagues.length === 0}>{syncMatches.isPending ? "Sincronizando..." : "Sincronizar importados"}</Button>
            <Button size="sm" onClick={() => importSelectedFixtures.mutate()} disabled={importSelectedFixtures.isPending || selectedLeagues.length === 0}>{importSelectedFixtures.isPending ? "Importando..." : "Importar todos los seleccionados"}</Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${discovery.isError ? "bg-destructive" : discovery.isFetching ? "bg-yellow-500" : "bg-emerald-500"}`} />{discovery.isError ? "Feed con errores" : discovery.isFetching ? "Consultando proveedor" : "Feed conectado"}</span>
          <span>Actualización automática cada 60 s</span>
          {discovery.dataUpdatedAt > 0 && <span>Última consulta: {new Date(discovery.dataUpdatedAt).toLocaleTimeString("es-CU", { hour: "2-digit", minute: "2-digit" })}</span>}
        </div>
      </header>

      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <div className="mb-4"><h2 className="text-sm font-semibold">Origen de los partidos</h2><p className="mt-0.5 text-xs text-muted-foreground">Solo se consultan partidos de deportes y competiciones previamente activados.</p></div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1.5 text-sm"><span className="text-xs font-medium text-muted-foreground">DEPORTE</span>
            <select className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm" value={sport} onChange={event => { setSport(event.target.value as SportCode); setLeagueId("all"); setSelectedIds([]); }}>
              {SPORTS.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
            </select>
          </label>
          <label className="space-y-1.5 text-sm"><span className="text-xs font-medium text-muted-foreground">COMPETICIÓN ACTIVA</span>
            <select className="h-11 w-full rounded-xl border border-input bg-background px-3 text-sm" value={leagueId} onChange={event => { setLeagueId(event.target.value); setSlugDraft(selectedLeagues.find(item => String(item.id) === event.target.value)?.sportScoreSlug ?? ""); setSelectedIds([]); }} disabled={discovery.isLoading || selectedLeagues.length === 0}>
              <option value="all">Todas las competiciones activas</option>
              {selectedLeagues.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
        {activeLeague && <div className="mt-4 rounded-xl border border-border bg-background p-3">
          <label className="block text-xs font-semibold text-muted-foreground" htmlFor="sportscore-league-slug">SLUG OFICIAL DE SPORTSCORE</label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input id="sportscore-league-slug" value={slugDraft ?? currentSlug} onChange={event => setSlugDraft(event.target.value)} placeholder="ej. australian-open-men-singles" className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm" />
            <Button size="sm" disabled={saveLeagueSlug.isPending || ((slugDraft ?? currentSlug).trim() === currentSlug)} onClick={() => saveLeagueSlug.mutate({ id: activeLeague.id, sportScoreSlug: (slugDraft ?? currentSlug).trim() || null })}>{saveLeagueSlug.isPending ? "Guardando..." : "Guardar slug"}</Button>
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Usa el identificador exacto del torneo en SportScore. Déjalo vacío para usar coincidencia por nombre.</p>
          {saveLeagueSlug.isError && <p className="mt-1 text-xs text-destructive">{errorMessage(saveLeagueSlug.error)}</p>}
        </div>}
        {discovery.data?.attribution && <a href={discovery.data.attribution.url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[11px] text-muted-foreground underline underline-offset-4">{discovery.data.attribution.text}</a>}
        {discovery.isLoading && <p className="mt-4 text-sm text-muted-foreground">Cargando calendario...</p>}
        {discovery.isError && <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-destructive"><span>{errorMessage(discovery.error)}</span><Button size="sm" variant="outline" onClick={() => discovery.refetch()}>Reintentar</Button></div>}
        {!discovery.isLoading && selectedLeagues.length === 0 && <p className="mt-4 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">No hay competiciones activas para este deporte. Actívalas primero desde la sección Eventos.</p>}
      </section>

      {selectedLeagues.length > 0 && <>
        <section className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">Disponibles</p><p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{eligibleMatches.length}</p></div>
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">En vivo</p><p className="mt-1 text-xl font-bold tabular-nums text-red-600 sm:text-2xl">{liveCount}</p></div>
          <div className="rounded-xl border border-border bg-card p-3 sm:p-4"><p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground sm:text-xs">Próximos</p><p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{upcomingCount}</p></div>
        </section>
        <section className="space-y-4">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
            <div><h2 className="text-lg font-semibold tracking-tight">{activeLeague?.name ?? "Calendario de competiciones activas"}</h2><p className="text-xs text-muted-foreground">{eligibleMatches.length} encuentros elegibles recibidos del proveedor.</p></div>
            <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar equipo o competición..." aria-label="Buscar equipo o competición" className="h-10 w-full rounded-xl border border-input bg-card px-3 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 xl:max-w-xs" />
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-2">
              {([{ value: "all", label: `Todos · ${eligibleMatches.length}` }, { value: "live", label: `En vivo · ${liveCount}` }, { value: "upcoming", label: `Próximos · ${upcomingCount}` }] as const).map(item => <button key={item.value} type="button" onClick={() => setStatusFilter(item.value)} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${statusFilter === item.value ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background text-muted-foreground hover:bg-muted"}`}>{item.label}</button>)}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="Filtrar por fecha" value={dateFilter} onChange={event => setDateFilter(event.target.value as DateFilter)} className="h-9 rounded-lg border border-input bg-background px-2 text-xs">
                <option value="all">Cualquier fecha</option><option value="today">Hoy</option><option value="week">Próximos 7 días</option>
              </select>
              <div className="flex rounded-lg border border-border p-0.5">
                <button type="button" onClick={() => setViewMode("cards")} className={`rounded-md px-2.5 py-1.5 text-xs ${viewMode === "cards" ? "bg-muted font-semibold" : "text-muted-foreground"}`}>Tarjetas</button>
                <button type="button" onClick={() => setViewMode("list")} className={`rounded-md px-2.5 py-1.5 text-xs ${viewMode === "list" ? "bg-muted font-semibold" : "text-muted-foreground"}`}>Lista</button>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={allVisibleSelected} onChange={selectVisible} className="h-4 w-4 accent-primary" />Seleccionar los {visibleMatches.length} visibles</label>
            <div className="flex items-center gap-2">
              {selectedIds.length > 0 && <button type="button" onClick={() => setSelectedIds([])} className="text-xs text-muted-foreground underline underline-offset-2">Limpiar selección ({selectedIds.length})</button>}
              <Button size="sm" disabled={!selectedMatches.length || batchPending || importMatch.isPending} onClick={importSelected}>{batchPending ? "Importando selección..." : `Importar seleccionados (${selectedMatches.length})`}</Button>
            </div>
          </div>
          {visibleMatches.length > 0 && (viewMode === "cards"
            ? <div className="grid gap-3 lg:grid-cols-2">{visibleMatches.map(renderMatch)}</div>
            : <div className="overflow-x-auto rounded-xl border border-border bg-card"><table className="w-full min-w-[650px] text-left text-xs"><thead className="bg-muted/50 text-muted-foreground"><tr><th className="p-3">Elegir</th><th className="p-3">Encuentro</th><th className="p-3">Competición</th><th className="p-3">Fecha</th><th className="p-3">Estado</th><th className="p-3">Acción</th></tr></thead><tbody>{visibleMatches.map(match => <tr key={match.externalId} className="border-t border-border"><td className="p-3"><input type="checkbox" checked={selectedIds.includes(match.externalId)} onChange={() => toggleSelected(match.externalId)} aria-label={`Seleccionar ${match.home} contra ${match.away}`} className="h-4 w-4 accent-primary" /></td><td className="p-3 font-semibold">{match.home} <span className="text-muted-foreground">vs</span> {match.away}{match.homeScore !== null && match.awayScore !== null && <span className="ml-2 font-mono">{match.homeScore}-{match.awayScore}</span>}</td><td className="p-3 text-muted-foreground">{match.competition}</td><td className="p-3 whitespace-nowrap">{formatDate(match.startsAt)}</td><td className="p-3"><span className={match.status === "live" ? "font-semibold text-red-500" : "text-muted-foreground"}>{match.status === "live" ? "En vivo" : "Próximo"}</span></td><td className="p-3"><Button size="sm" variant="outline" disabled={importMatch.isPending || batchPending} onClick={() => importMatch.mutate({ externalId: match.externalId, leagueId: leagueFor(match)?.id ?? 0 })}>Importar</Button></td></tr>)}</tbody></table></div>
          )}
          {visibleMatches.length === 0 && <div className="rounded-2xl border border-dashed border-border bg-card p-8 text-center"><p className="text-sm font-medium">No hay partidos para mostrar</p><p className="mt-1 text-xs text-muted-foreground">Prueba otros filtros o actualiza el calendario del proveedor.</p></div>}
          {importMatch.isError && <p className="text-sm text-destructive">{errorMessage(importMatch.error)}</p>}
          {syncMatches.isError && <p className="text-sm text-destructive">{errorMessage(syncMatches.error)}</p>}
          {syncMatches.isSuccess && <p className="text-xs text-muted-foreground">Última sincronización completada. Consulta la lista para ver los datos recibidos.</p>}
        </section>
      </>}

      <aside className="rounded-2xl border border-border bg-muted/30 p-4 sm:p-5">
        <h3 className="text-sm font-semibold">Flujo seguro de publicación</h3>
        <div className="mt-3 grid gap-3 text-xs leading-relaxed text-muted-foreground md:grid-cols-3">
          <p><strong className="mb-1 block text-foreground">1. Selección controlada</strong>Solo aparecen encuentros de competiciones activadas por administración.</p>
          <p><strong className="mb-1 block text-foreground">2. Borrador privado</strong>La importación individual o por lote no publica el evento ni activa apuestas.</p>
          <p><strong className="mb-1 block text-foreground">3. Publicación manual</strong>Configura mercados y cuotas válidas y habilita el evento desde <a href="/admin/events" className="underline underline-offset-2">Eventos</a>.</p>
        </div>
        <p className="mt-3 border-t border-border pt-3 text-[11px] text-muted-foreground">Los datos del proveedor se usan para calendario, participantes y marcador; las cuotas y mercados siguen bajo control del personal de BetPro. No se generan partidos ficticios ni se publican eventos automáticamente.</p>
      </aside>
    </div>
  </AdminLayout>;
}
