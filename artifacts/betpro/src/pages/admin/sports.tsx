import { useGetSports, useUpdateSport, customFetch } from "@workspace/api-client-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";

type ProviderStatus = {
  configured: boolean;
  provider: string;
  sport: string;
  dailyBudget: number;
  requestsUsedToday: number;
  requestsRemaining: number;
  lastSyncAt: string | null;
  lastError: string | null;
  importedFixtures: number;
  oddsFixturesPerSync: number;
  intervalMinutes: number;
};

export default function AdminSports() {
  const { data, isLoading, refetch } = useGetSports();
  const updateSport = useUpdateSport();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const sports = Array.isArray(data) ? data : [];
  const provider = useQuery({
    queryKey: ["api-football-provider-status"],
    queryFn: () => customFetch<ProviderStatus>("/api/sports/provider/status"),
    refetchInterval: 60_000,
  });
  const syncProvider = useMutation({
    mutationFn: () => customFetch<{ importedFixtures: number; oddsRequested: number; status: ProviderStatus }>(
      "/api/sports/provider/sync", { method: "POST" },
    ),
    onSuccess: async result => {
      await queryClient.invalidateQueries();
      await refetch();
      toast({ title: "Sincronización completada", description: `${result.importedFixtures} partidos importados; ${result.oddsRequested} consultas de cuotas.` });
    },
    onError: (err: any) => {
      toast({ title: "No se pudo sincronizar", description: err?.data?.error || "Comprueba la clave y el límite de API-Football.", variant: "destructive" });
      provider.refetch();
    },
  });

  const handleToggle = async (sport: any) => {
    try {
      await updateSport.mutateAsync({ id: sport.id, data: { isActive: !sport.isActive } });
      refetch();
      toast({ title: "Deporte actualizado" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  const status = provider.data;
  const formatDate = (value: string | null | undefined) => value
    ? new Date(value).toLocaleString("es-CU", { dateStyle: "short", timeStyle: "short" })
    : "Sin sincronizaciones";

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-black">Deportes y proveedor de datos</h1>
          <p className="text-sm text-muted-foreground mt-1">Gestiona los deportes visibles y el feed de partidos reales.</p>
        </div>

        <section className="bg-card border border-border rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-bold">API-Football · Fútbol</h2>
              <p className="text-sm text-muted-foreground mt-1">Importa ligas, equipos, partidos y cuotas 1X2 disponibles en tu plan.</p>
            </div>
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${status?.configured ? "bg-primary/15 text-primary" : "bg-yellow-500/15 text-yellow-500"}`}>
              {provider.isLoading ? "Comprobando..." : status?.configured ? "Clave detectada" : "Clave no detectada"}
            </span>
          </div>
          {status && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div className="rounded-lg bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Solicitudes hoy</p><p className="text-lg font-bold tabular-nums">{status.requestsUsedToday}/{status.dailyBudget}</p></div>
              <div className="rounded-lg bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Disponibles</p><p className="text-lg font-bold tabular-nums">{status.requestsRemaining}</p></div>
              <div className="rounded-lg bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Partidos importados</p><p className="text-lg font-bold tabular-nums">{status.importedFixtures}</p></div>
              <div className="rounded-lg bg-muted/30 p-3"><p className="text-xs text-muted-foreground">Intervalo automático</p><p className="text-lg font-bold tabular-nums">{status.intervalMinutes} min</p></div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">Última sincronización: {formatDate(status?.lastSyncAt)}</p>
          {!status?.configured && !provider.isLoading && (
            <p className="text-sm text-yellow-500">Añade API_FOOTBALL_KEY en las variables de entorno del servicio backend de Render y espera el redeploy.</p>
          )}
          {status?.lastError && <p className="text-sm text-destructive">Último error: {status.lastError}</p>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => syncProvider.mutate()} disabled={!status?.configured || syncProvider.isPending || (status?.requestsRemaining ?? 0) <= 0}>
              {syncProvider.isPending ? "Sincronizando..." : "Sincronizar ahora"}
            </Button>
            <Button variant="outline" onClick={() => { provider.refetch(); refetch(); }}>Actualizar estado</Button>
          </div>
          <p className="text-xs text-muted-foreground">La sincronización automática se ejecuta cada 3 horas y limita las consultas de cuotas para respetar el plan gratuito. El proveedor puede no ofrecer cuotas para todos los partidos. Los eventos finalizados o cancelados quedan suspendidos para revisión y liquidación administrativa; nunca se liquidan apuestas automáticamente.</p>
        </section>

        <section className="space-y-3">
          <h2 className="font-bold">Deportes habilitados</h2>
          {isLoading ? (
            <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-16 animate-pulse" />)}</div>
          ) : sports.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-5 text-sm text-muted-foreground">Todavía no hay deportes. La primera sincronización de API-Football creará Fútbol si la clave es válida.</div>
          ) : (
            <div className="bg-card border border-border rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead className="border-b border-border">
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">Deporte</th>
                    <th className="px-4 py-3 font-medium">Slug</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sports.map((sport: any) => (
                    <tr key={sport.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3"><span className="text-lg mr-2">{sport.icon}</span><span className="font-medium">{sport.name}</span></td>
                      <td className="px-4 py-3 text-muted-foreground font-mono text-xs">{sport.slug}</td>
                      <td className="px-4 py-3"><span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${sport.isActive ? "bg-primary/20 text-primary" : "bg-destructive/20 text-destructive"}`}>{sport.isActive ? "Activo" : "Inactivo"}</span></td>
                      <td className="px-4 py-3"><Button size="sm" variant="outline" className="h-7 px-2 text-xs" onClick={() => handleToggle(sport)} disabled={updateSport.isPending}>{sport.isActive ? "Desactivar" : "Activar"}</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AdminLayout>
  );
}
