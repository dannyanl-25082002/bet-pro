import { Fragment, useState } from "react";
import { Link } from "wouter";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { buildSportMarket, getSportMarketTemplates } from "@/lib/market-templates";
import AdminLayout from "./layout";
import DailyComboManager from "@/components/admin/daily-combo-manager";

const api = {
  get: <T,>(path: string) => customFetch<T>(path),
  send: <T,>(method: string, path: string, body?: unknown) =>
    customFetch<T>(path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }),
};
const errorText = (err: any, fallback: string): string => err?.data?.error ?? fallback;
const asList = (value: any): any[] => (Array.isArray(value) ? value : value?.data ?? []);

const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const STATUS_COLOR: Record<string, string> = {
  upcoming: "bg-blue-400/20 text-blue-400",
  live: "bg-destructive/20 text-destructive",
  suspended: "bg-yellow-400/20 text-yellow-400",
  finished: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};
const STATUS_LABEL: Record<string, string> = { upcoming: "próximo", live: "en vivo", suspended: "suspendido", finished: "finalizado", cancelled: "cancelado" };

function useRefreshEvents() {
  const queryClient = useQueryClient();
  return (eventId?: number) => {
    queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    if (eventId) queryClient.invalidateQueries({ queryKey: ["admin-event", eventId] });
  };
}

// ───────────────────────── Crear evento ─────────────────────────
function CreateEventForm({ onCreated }: { onCreated: (eventId: number) => void }) {
  const { toast } = useToast();
  const refresh = useRefreshEvents();
  const [sportId, setSportId] = useState("");
  const [leagueId, setLeagueId] = useState("");
  const [homeId, setHomeId] = useState("");
  const [awayId, setAwayId] = useState("");
  const [start, setStart] = useState("");
  const [featured, setFeatured] = useState(false);

  const sports = useQuery({ queryKey: ["admin-sports"], queryFn: () => api.get<any>("/api/sports") });
  const leagues = useQuery({ queryKey: ["admin-leagues", sportId], enabled: !!sportId, queryFn: () => api.get<any>(`/api/leagues?sportId=${sportId}`) });
  const teams = useQuery({ queryKey: ["admin-teams", leagueId], enabled: !!leagueId, queryFn: () => api.get<any>(`/api/teams?leagueId=${leagueId}`) });

  const create = useMutation({
    mutationFn: () => api.send<any>("POST", "/api/events", {
      sportId: Number(sportId), leagueId: Number(leagueId), homeTeamId: Number(homeId), awayTeamId: Number(awayId),
      startTime: new Date(start).toISOString(), isFeatured: featured,
    }),
    onSuccess: (event) => {
      toast({ title: "Evento creado", description: "Ahora añade sus mercados y cuotas." });
      refresh();
      onCreated(event.id);
    },
    onError: (err) => toast({ title: "No se pudo crear", description: errorText(err, "Revisa los datos"), variant: "destructive" }),
  });

  const submit = (): ReturnType<typeof toast> | void => {
    if (!sportId || !leagueId || !homeId || !awayId || !start) return toast({ title: "Faltan datos", description: "Completa todos los campos", variant: "destructive" });
    if (homeId === awayId) return toast({ title: "Equipos repetidos", description: "El local y el visitante deben ser distintos", variant: "destructive" });
    if (Number.isNaN(new Date(start).getTime())) return toast({ title: "Fecha no válida", variant: "destructive" });
    create.mutate();
  };

  return (
    <div className="bg-card border border-border rounded-xl p-4 space-y-4">
      <h2 className="font-bold">Nuevo evento</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Deporte</Label>
          <select className={selectClass} value={sportId} onChange={e => { setSportId(e.target.value); setLeagueId(""); setHomeId(""); setAwayId(""); }}>
            <option value="">Selecciona...</option>
            {asList(sports.data).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>Liga</Label>
          <select className={selectClass} value={leagueId} disabled={!sportId} onChange={e => { setLeagueId(e.target.value); setHomeId(""); setAwayId(""); }}>
            <option value="">Selecciona...</option>
            {asList(leagues.data).map((l: any) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>Local</Label>
          <select className={selectClass} value={homeId} disabled={!leagueId} onChange={e => setHomeId(e.target.value)}>
            <option value="">Selecciona...</option>
            {asList(teams.data).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>Visitante</Label>
          <select className={selectClass} value={awayId} disabled={!leagueId} onChange={e => setAwayId(e.target.value)}>
            <option value="">Selecciona...</option>
            {asList(teams.data).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label>Inicio</Label>
          <Input type="datetime-local" value={start} onChange={e => setStart(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 text-sm pt-6">
          <input type="checkbox" checked={featured} onChange={e => setFeatured(e.target.checked)} />
          Destacar en la portada
        </label>
      </div>
      <div className="flex gap-2">
        <Button onClick={submit} disabled={create.isPending}>{create.isPending ? "Creando..." : "Crear evento"}</Button>
      </div>
      {asList(sports.data).length === 0 && !sports.isLoading && (
        <p className="text-xs text-muted-foreground">Aún no hay deportes cargados. Cárgalos con el seed o por la API antes de crear eventos.</p>
      )}
    </div>
  );
}

// ───────────────────────── Mercados y cuotas ─────────────────────────
function OddRow({ odd, onChanged }: { odd: any; onChanged: () => void }) {
  const { toast } = useToast();
  const [value, setValue] = useState(Number(odd.value).toFixed(2));
  const dirty = Number(value) !== Number(odd.value);
  const save = useMutation({
    mutationFn: (body: { value?: number; isActive?: boolean }) => api.send("PATCH", `/api/markets/odds/${odd.id}`, body),
    onSuccess: () => { toast({ title: "Cuota actualizada" }); onChanged(); },
    onError: (err) => toast({ title: "Error", description: errorText(err, "No se pudo actualizar"), variant: "destructive" }),
  });
  return (
    <div className="flex items-center gap-2">
      <span className={cn("text-sm flex-1 truncate", !odd.isActive && "line-through text-muted-foreground")}>{odd.label}</span>
      <Input className="w-24 h-8" type="number" step="0.01" min="1.01" value={value} onChange={e => setValue(e.target.value)} />
      <Button size="sm" className="h-8" disabled={!dirty || save.isPending} onClick={() => save.mutate({ value: Number(value) })}>Guardar</Button>
      <Button size="sm" variant="outline" className="h-8" disabled={save.isPending} onClick={() => save.mutate({ isActive: !odd.isActive })}>
        {odd.isActive ? "Ocultar" : "Mostrar"}
      </Button>
    </div>
  );
}

function AddMarketForm({ eventId, sportName, onAdded }: { eventId: number; sportName: string; onAdded: () => void }) {
  const { toast } = useToast();
  const [template, setTemplate] = useState("winner");
  const [line, setLine] = useState("");
  const [customName, setCustomName] = useState("");
  const [customLabels, setCustomLabels] = useState("");
  const [values, setValues] = useState<string[]>([]);

  const templates = getSportMarketTemplates(sportName);
  const selectedTemplate = templates.some(item => item.id === template) ? template : templates[0]?.id ?? "winner";
  const meta = templates.find(item => item.id === selectedTemplate)!;
  const lineNumber = line === "" ? meta.line?.defaultValue : Number(line);
  const built = buildSportMarket(selectedTemplate, sportName, { line: lineNumber, customName, customLabels: customLabels.split(",") });
  const customTemplate = selectedTemplate === "custom" || selectedTemplate.endsWith("_custom");

  const create = useMutation({
    mutationFn: () => {
      if (!built) throw new Error("incompleto");
      return api.send("POST", "/api/markets", {
        eventId, type: built.type, name: built.name,
        odds: built.labels.map((label, i) => ({ label, value: Number(values[i]) })),
      });
    },
    onSuccess: () => { toast({ title: "Mercado creado" }); setValues([]); onAdded(); },
    onError: (err) => toast({ title: "No se pudo crear el mercado", description: errorText(err, "Revisa nombre, etiquetas y cuotas"), variant: "destructive" }),
  });

  const submit = (): ReturnType<typeof toast> | void => {
    if (!built) return toast({ title: "Completa el mercado", description: "Revisa la línea, el nombre y las etiquetas", variant: "destructive" });
    const invalid = built.labels.some((_, i) => !(Number(values[i]) >= 1.01));
    if (invalid) return toast({ title: "Cuotas no válidas", description: "Cada cuota debe ser 1.01 o más", variant: "destructive" });
    create.mutate();
  };

  return (
    <div className="border border-dashed border-border rounded-lg p-3 space-y-3">
      <p className="text-sm font-semibold">Añadir mercado</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Tipo</Label>
          <select className={selectClass} value={template} onChange={e => { setTemplate(e.target.value as TemplateId); setLine(""); setValues([]); }}>
            {TEMPLATES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </div>
        {meta.line && (
          <div className="space-y-1.5">
            <Label>{meta.line.label}</Label>
            <Input type="number" step="0.25" value={line} placeholder={String(meta.line.defaultValue)} onChange={e => setLine(e.target.value)} />
          </div>
        )}
        {customTemplate && (
          <>
            <div className="space-y-1.5">
              <Label>Nombre del mercado</Label>
              <Input value={customName} onChange={e => setCustomName(e.target.value)} placeholder="Primer gol" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">              <Label>Opciones (separadas por comas)</Label>
              <Input value={customLabels} onChange={e => { setCustomLabels(e.target.value); setValues([]); }} placeholder="Local, Visitante, Ninguno" />
            </div>
          </>
        )}
      </div>
      {built && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{built.name}</p>
          {built.labels.map((label, i) => (
            <div key={label} className="flex items-center gap-2">
              <span className="text-sm flex-1">{label}</span>
              <Input className="w-24 h-8" type="number" step="0.01" min="1.01" placeholder="Cuota" value={values[i] ?? ""}
                onChange={e => setValues(prev => { const next = [...prev]; next[i] = e.target.value; return next; })} />
            </div>
          ))}
          {built.manual && <p className="text-xs text-yellow-400">Este mercado no se liquida solo: al cerrar el evento tendrás que resolverlo en "Resolver".</p>}
        </div>
      )}
      <Button size="sm" onClick={submit} disabled={create.isPending}>{create.isPending ? "Creando..." : "Crear mercado"}</Button>
    </div>
  );
}

function MarketsPanel({ eventId }: { eventId: number }) {
  const { toast } = useToast();
  const refresh = useRefreshEvents();
  const detail = useQuery({ queryKey: ["admin-event", eventId], queryFn: () => api.get<any>(`/api/events/admin/${eventId}`) });
  const toggle = useMutation({
    mutationFn: ({ id, body }: { id: number; body: { isLocked?: boolean; isActive?: boolean } }) => api.send("PATCH", `/api/markets/${id}`, body),
    onSuccess: () => refresh(eventId),
    onError: (err) => toast({ title: "Error", description: errorText(err, "No se pudo actualizar"), variant: "destructive" }),
  });

  if (detail.isLoading) return <p className="text-sm text-muted-foreground">Cargando mercados...</p>;
  if (detail.isError) return <p className="text-sm text-destructive">No se pudieron cargar los mercados.</p>;
  const markets: any[] = detail.data?.markets ?? [];

  return (
    <div className="space-y-3">
      {markets.length === 0 && <p className="text-sm text-muted-foreground">Este evento aún no tiene mercados.</p>}
      {markets.map(market => (
        <div key={market.id} className="bg-background border border-border rounded-lg p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{market.name} <span className="text-xs font-normal text-muted-foreground">({market.type})</span></p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={toggle.isPending} onClick={() => toggle.mutate({ id: market.id, body: { isLocked: !market.isLocked } })}>
                {market.isLocked ? "Desbloquear" : "Bloquear"}
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={toggle.isPending} onClick={() => toggle.mutate({ id: market.id, body: { isActive: !market.isActive } })}>
                {market.isActive ? "Desactivar" : "Activar"}
              </Button>
            </div>
          </div>
          {(market.odds ?? []).map((odd: any) => <OddRow key={`${odd.id}-${odd.value}-${odd.isActive}`} odd={odd} onChanged={() => refresh(eventId)} />)}
        </div>
      ))}
      <AddMarketForm key={`${eventId}-${detail.data?.sport?.id ?? detail.data?.sport?.slug ?? "sport"}`} eventId={eventId} sportName={detail.data?.sport?.name ?? detail.data?.sport?.slug ?? ""} onAdded={() => refresh(eventId)} />
    </div>
  );
}

// ───────────────────────── Liquidar ─────────────────────────
function SettleBox({ event, onDone }: { event: any; onDone: () => void }) {
  const { toast } = useToast();
  const [home, setHome] = useState(String(event.homeScore ?? 0));
  const [away, setAway] = useState(String(event.awayScore ?? 0));
  const [statisticsJson, setStatisticsJson] = useState("");
  const [pendingManual, setPendingManual] = useState<number | null>(null);
  const name = `${event.homeTeam?.name} vs ${event.awayTeam?.name}`;

  const settle = useMutation({
    mutationFn: () => {
      const body: any = { homeScore: Number(home), awayScore: Number(away) };
      if (statisticsJson.trim()) body.statistics = JSON.parse(statisticsJson);
      return api.send<any>("POST", `/api/events/${event.id}/settle`, body);
    },
    onSuccess: (result) => {
      const manual = result?.pendingManualSelections?.length ?? 0;
      setPendingManual(manual);
      toast({ title: "Evento liquidado", description: manual > 0 ? `${manual} selección(es) necesitan resolución manual.` : "Todas las apuestas se liquidaron." });
      onDone();
    },
    onError: (err) => toast({ title: "No se pudo liquidar", description: errorText(err, "Inténtalo de nuevo; si el evento quedó suspendido, puedes reintentar."), variant: "destructive" }),
  });

  const submit = (): ReturnType<typeof toast> | void => {
    const h = Number(home), a = Number(away);
    if (!Number.isInteger(h) || !Number.isInteger(a) || h < 0 || a < 0) return toast({ title: "Marcador no válido", variant: "destructive" });
    try {
      if (statisticsJson.trim()) { const parsed = JSON.parse(statisticsJson); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON"); }
    } catch { return toast({ title: "Estadísticas no válidas", description: "Introduce un objeto JSON válido.", variant: "destructive" }); }
    if (window.confirm(`Liquidar ${name} con resultado ${h} - ${a}.

Se pagarán o cerrarán TODAS las apuestas de este evento. No se puede deshacer.`)) settle.mutate();
  };

  return (
    <div className="bg-background border border-border rounded-lg p-3 space-y-2">
      <p className="text-sm font-semibold">Resultado final y liquidación</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">{event.homeTeam?.name}</span>
        <Input className="w-16 h-8" type="number" min="0" value={home} onChange={e => setHome(e.target.value)} />
        <span>-</span>
        <Input className="w-16 h-8" type="number" min="0" value={away} onChange={e => setAway(e.target.value)} />
        <span className="text-sm">{event.awayTeam?.name}</span>
        <Button size="sm" onClick={submit} disabled={settle.isPending}>{settle.isPending ? "Liquidando..." : "Liquidar"}</Button>
      </div>
      <div className="space-y-1">
        <Label>Estadísticas verificadas (JSON opcional)</Label>
        <textarea className="min-h-24 w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
          value={statisticsJson} onChange={e => setStatisticsJson(e.target.value)}
          placeholder='{"firstHalfHomeScore":1,"firstHalfAwayScore":0,"homeCorners":5,"awayCorners":4,"homeCards":2,"awayCards":1,"playerStats":[{"player":"Nombre","stat":"goals","value":1}]}' />
        <p className="text-[11px] text-muted-foreground">Solo introduce datos confirmados. Los mercados sin estadísticas suficientes seguirán pendientes de resolución manual. En un reintento debes enviar los mismos datos.</p>
      </div>
      {pendingManual !== null && pendingManual > 0 && (
        <p className="text-xs text-yellow-400">
          Hay {pendingManual} selección(es) por resolver a mano. <Link href="/admin/manual-resolution"><span className="underline cursor-pointer">Ir a Resolver</span></Link>
        </p>
      )}
    </div>
  );
}


// ───────────────────────── Competiciones del proveedor ─────────────────────────
function ProviderCompetitionsPanel() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [sport, setSport] = useState("football");
  const [search, setSearch] = useState("");
  const [showOnlyRecommended, setShowOnlyRecommended] = useState(false);
  const query = useQuery({
    queryKey: ["sportscore-competitions", sport, search],
    queryFn: () => api.get<any>(`/api/providers/sportscore/admin/competitions?sport=${sport}&search=${encodeURIComponent(search)}`),
    staleTime: 30000,
    retry: false,
  });
  const saveLeague = useMutation({
    mutationFn: (item: { name: string; country: string; selected: boolean }) =>
      api.send("POST", "/api/providers/sportscore/admin/leagues", { sport, name: item.name, country: item.country, selected: item.selected }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sportscore-competitions", sport] });
      queryClient.invalidateQueries({ queryKey: ["admin-leagues"] });
      toast({ title: "Competición actualizada" });
    },
    onError: (err) => toast({ title: "No se pudo actualizar", description: errorText(err, "Revisa la conexión con el proveedor"), variant: "destructive" }),
  });
  const importMatch = useMutation({
    mutationFn: (item: { externalId: string; leagueId: number }) =>
      api.send<any>("POST", "/api/providers/sportscore/admin/import", { sport, externalId: item.externalId, leagueId: item.leagueId }),
    onSuccess: (result) => {
      toast({ title: result?.alreadyImported ? "Partido ya importado" : "Partido importado", description: result?.message ?? "El partido quedó como borrador privado." });
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    },
    onError: (err) => toast({ title: "No se pudo importar", description: errorText(err, "Actualiza la lista y comprueba que la competición esté activa"), variant: "destructive" }),
  });
  const sync = useMutation({
    mutationFn: () => api.send<any>("POST", "/api/providers/sportscore/admin/sync", { sport }),
    onSuccess: (result) => {
      toast({ title: "Sincronización completada", description: `${result.updated} eventos actualizados; ${result.awaitingManualSettlement} requieren revisión manual.` });
      query.refetch();
      queryClient.invalidateQueries({ queryKey: ["admin-events"] });
    },
    onError: (err) => toast({ title: "No se pudo sincronizar", description: errorText(err, "Selecciona al menos una competición"), variant: "destructive" }),
  });
  const competitions: any[] = query.data?.competitions ?? [];
  const visible = showOnlyRecommended ? competitions.filter(item => item.recommended) : competitions;
  const selectedNames = new Set(competitions.filter(item => item.selected).map(item => item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "")));
  const matches: any[] = (query.data?.matches ?? []).filter((match: any) => match.competition && selectedNames.has(match.competition.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "")));
  const selected = competitions.filter(item => item.selected);
  const leagueIdByName = new Map(selected.map(item => [item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ""), item.leagueId]));

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-bold text-lg">Competiciones y ligas</h2>
          <p className="text-xs text-muted-foreground">Elige qué competiciones puede sincronizar e importar BetPro. Las nuevas selecciones no publican partidos automáticamente.</p>
        </div>
        <Button size="sm" variant="outline" disabled={sync.isPending || selected.length === 0} onClick={() => sync.mutate()}>
          {sync.isPending ? "Actualizando..." : "Actualizar partidos seleccionados"}
        </Button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[180px_1fr_auto]">
        <select className={selectClass} value={sport} onChange={e => setSport(e.target.value)}>
          <option value="football">Fútbol</option>
          <option value="basketball">Baloncesto</option>
          <option value="tennis">Tenis</option>
        </select>
        <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar por competición o país..." aria-label="Buscar competición" />
        <Button size="sm" variant={showOnlyRecommended ? "default" : "outline"} onClick={() => setShowOnlyRecommended(value => !value)}>
          {showOnlyRecommended ? "Ver todas" : "Sugeridas"}
        </Button>
      </div>
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        <span>{query.data?.selectedCount ?? selected.length} competiciones activas</span>
        <span>{matches.length} partidos disponibles para importar</span>
        <span>Feed: hoy y mañana</span>
      </div>
      {query.isLoading && <p className="text-sm text-muted-foreground">Consultando competiciones...</p>}
      {query.isError && <p className="text-sm text-destructive">No se pudo consultar el catálogo. Comprueba que el proveedor esté disponible.</p>}
      {!query.isLoading && !query.isError && visible.length === 0 && <p className="text-sm text-muted-foreground">No hay resultados para esta búsqueda.</p>}
      <div className="grid gap-2 md:grid-cols-2">
        {visible.map((item: any) => (
          <article key={item.name} className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-sm">{item.name}</p>
                <p className="text-xs text-muted-foreground">{item.country}</p>
              </div>
              <div className="flex flex-wrap justify-end gap-1">
                {item.recommended && <span className="rounded-full bg-primary/10 text-primary px-2 py-0.5 text-[10px]">Recomendada</span>}
                {item.sourceAvailable && <span className="rounded-full bg-green-500/10 text-green-600 px-2 py-0.5 text-[10px]">Feed disponible</span>}
                {item.selected && <span className="rounded-full bg-muted px-2 py-0.5 text-[10px]">Activa</span>}
              </div>
            </div>            {item.recommendationReason && <p className="text-[11px] text-muted-foreground">{item.recommendationReason}</p>}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{item.availableMatches} partidos próximos/en vivo detectados</span>
              <Button size="sm" variant={item.selected ? "outline" : "default"} disabled={saveLeague.isPending} onClick={() => saveLeague.mutate({ name: item.name, country: item.country, selected: !item.selected })}>
                {item.selected ? "Desactivar" : "Activar"}
              </Button>
            </div>
          </article>
        ))}
      </div>
      {matches.length > 0 && (
        <div className="space-y-2">
          <h3 className="font-semibold text-sm">Partidos de tus competiciones activas</h3>
          {matches.map((match: any) => {
            const key = match.competition.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
            const leagueId = leagueIdByName.get(key);
            return <div key={match.externalId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">{match.home} vs {match.away}</p>
                <p className="text-xs text-muted-foreground">{match.competition} · {match.startsAt ? new Date(match.startsAt).toLocaleString("es-CU") : "Fecha no disponible"} · {match.status === "live" ? "En vivo" : "Próximo"}</p>
              </div>
              <Button size="sm" disabled={!leagueId || importMatch.isPending} onClick={() => importMatch.mutate({ externalId: match.externalId, leagueId: Number(leagueId) })}>Importar borrador</Button>
            </div>;
          })}
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">{query.data?.catalogNote ?? "Las sugerencias son orientativas, no estadísticas verificadas de búsquedas. Que una liga esté sugerida no garantiza que el proveedor tenga su calendario."}</p>
      <p className="text-[11px] text-muted-foreground">Las competiciones sin partidos en el feed pueden quedar seleccionadas, pero no generarán eventos hasta que el proveedor publique sus encuentros. Las nuevas importaciones permanecen privadas hasta configurar mercados, cuotas y publicación.</p>
    </section>
  );
}


// ───────────────────────── Página ─────────────────────────
export default function AdminEvents() {
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const { toast } = useToast();
  const refresh = useRefreshEvents();

  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["admin-events", page], queryFn: () => api.get<any>(`/api/events/admin?page=${page}&limit=20`) });
  const events: any[] = data?.data ?? [];
  const total: number = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / 20));

  const changeStatus = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) => api.send("PATCH", `/api/events/${id}`, { status }),
    onSuccess: () => { toast({ title: "Evento actualizado" }); refresh(); },
    onError: (err) => toast({ title: "Error", description: errorText(err, "No se pudo actualizar"), variant: "destructive" }),
  });
  const cancel = useMutation({
    mutationFn: (id: number) => api.send("POST", `/api/events/${id}/cancel`),
    onSuccess: () => { toast({ title: "Evento cancelado", description: "Las apuestas pendientes se reembolsaron." }); refresh(); },
    onError: (err) => toast({ title: "No se pudo cancelar", description: errorText(err, "Puedes reintentar: la cancelación es repetible."), variant: "destructive" }),
  });

  const confirmCancel = (event: any) => {
    if (window.confirm(`Cancelar ${event.homeTeam?.name} vs ${event.awayTeam?.name}.

Se reembolsarán todas las apuestas pendientes de este evento. No se puede deshacer.`)) cancel.mutate(event.id);
  };
  const formatTime = (d: string) => new Date(d).toLocaleDateString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const busy = changeStatus.isPending || cancel.isPending;

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-black">Eventos</h1>
            <span className="text-sm text-muted-foreground">{total} total</span>
          </div>
          <Button onClick={() => setShowCreate(v => !v)}>{showCreate ? "Cerrar" : "Nuevo evento"}</Button>
        </div>

        {showCreate && <CreateEventForm onCreated={(id) => { setShowCreate(false); setExpanded(id); }} />}

        <DailyComboManager />

        <ProviderCompetitionsPanel />

        {isLoading ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-16 animate-pulse" />)}</div>
        ) : isError ? (
          <div className="bg-card border border-border rounded-xl p-6 text-center space-y-3">
            <p className="text-sm text-destructive">No se pudieron cargar los eventos.</p>
            <Button variant="outline" size="sm" onClick={() => refetch()}>Reintentar</Button>
          </div>
        ) : events.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-8 text-center text-sm text-muted-foreground">Todavía no hay eventos. Crea el primero con "Nuevo evento".</div>
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border">
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Evento</th>
                    <th className="px-4 py-3 font-medium">Fecha</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium">Resultado</th>
                    <th className="px-4 py-3 font-medium">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {events.map((event: any) => {
                    const open = event.status === "upcoming" || event.status === "live" || event.status === "suspended";
                    return (
                      <Fragment key={event.id}>
                        <tr className="hover:bg-muted/30 align-top">
                          <td className="px-4 py-3">
                            <p className="font-medium">{event.homeTeam?.name} vs {event.awayTeam?.name}</p>
                            <p className="text-xs text-muted-foreground">{event.sport?.name} · {event.league?.name}</p>
                          </td>
                          <td className="px-4 py-3 text-muted-foreground text-xs whitespace-nowrap">{formatTime(event.startTime)}</td>
                          <td className="px-4 py-3">
                            <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", STATUS_COLOR[event.status] ?? "bg-muted text-muted-foreground")}>
                              {STATUS_LABEL[event.status] ?? event.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-sm">{event.status === "live" || event.status === "finished" || event.status === "suspended" ? `${event.homeScore ?? 0} - ${event.awayScore ?? 0}` : "-"}</td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              <Button size="sm" variant="outline" className="text-xs h-7 px-2" onClick={() => setExpanded(expanded === event.id ? null : event.id)}>
                                {expanded === event.id ? "Cerrar" : open ? "Gestionar" : "Ver"}
                              </Button>
                              {event.status === "upcoming" && <Button size="sm" variant="outline" className="text-xs h-7 px-2" disabled={busy} onClick={() => changeStatus.mutate({ id: event.id, status: "live" })}>En vivo</Button>}
                              {event.status === "live" && <Button size="sm" variant="outline" className="text-xs h-7 px-2" disabled={busy} onClick={() => changeStatus.mutate({ id: event.id, status: "upcoming" })}>Pausar</Button>}
                              {(event.status === "upcoming" || event.status === "live") && <Button size="sm" variant="outline" className="text-xs h-7 px-2" disabled={busy} onClick={() => changeStatus.mutate({ id: event.id, status: "suspended" })}>Suspender</Button>}
                              {event.status === "suspended" && <Button size="sm" variant="outline" className="text-xs h-7 px-2" disabled={busy} onClick={() => changeStatus.mutate({ id: event.id, status: "live" })}>Reabrir</Button>}
                              {open && <Button size="sm" variant="destructive" className="text-xs h-7 px-2" disabled={busy} onClick={() => confirmCancel(event)}>Cancelar</Button>}
                            </div>
                          </td>
                        </tr>
                        {expanded === event.id && (
                          <tr>
                            <td colSpan={5} className="px-4 py-4 bg-muted/20 space-y-4">
                              {open && <SettleBox event={event} onDone={() => refresh(event.id)} />}
                              <MarketsPanel eventId={event.id} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40 hover:bg-muted">Anterior</button>
            <span className="text-xs text-muted-foreground">Página {page} de {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40 hover:bg-muted">Siguiente</button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}