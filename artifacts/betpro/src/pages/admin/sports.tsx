import { useGetSports, useUpdateSport, customFetch } from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";

type ProviderRecord = {
  id: number;
  code: string;
  name: string;
  enabled: boolean;
  supportsLive: boolean;
  minPollIntervalSeconds: number;
  commercialStatus: "unverified" | "approved" | "restricted" | "rejected";
  termsUrl: string | null;
  attributionText: string | null;
  attributionUrl: string | null;
  lastRun: { status: string; startedAt: string; finishedAt: string | null; message: string | null } | null;
};

export default function AdminSports() {
  const { data, isLoading, refetch } = useGetSports();
  const updateSport = useUpdateSport();
  const { toast } = useToast();
  const sports = Array.isArray(data) ? data : [];
  const providers = useQuery({
    queryKey: ["sports-provider-registry"],
    queryFn: () => customFetch<{ data: ProviderRecord[] }>("/api/providers"),
    refetchInterval: 60_000,
  });

  const handleToggle = async (sport: any) => {
    try {
      await updateSport.mutateAsync({ id: sport.id, data: { isActive: !sport.isActive } });
      await refetch();
      toast({ title: "Deporte actualizado" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  const providerRows = providers.data?.data ?? [];
  const statusLabel = (status: ProviderRecord["commercialStatus"]) => ({
    unverified: "Términos sin verificar",
    approved: "Uso autorizado",
    restricted: "Uso restringido",
    rejected: "No autorizado",
  }[status]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-black">Deportes y proveedores de datos</h1>
          <p className="text-sm text-muted-foreground mt-1">Gestiona los deportes visibles y supervisa las fuentes deportivas autorizadas.</p>
        </div>

        <section className="bg-card border border-border rounded-xl p-4 sm:p-5 space-y-3">
          <div>
            <h2 className="font-bold">Migración multideporte</h2>
            <p className="text-sm text-muted-foreground mt-1">
              API-Football está retirado. Ya no se ejecutan sincronizaciones automáticas ni se importan cuotas desde proveedores.
              Las cuotas y sus cambios permanecen bajo control manual del equipo.
            </p>
          </div>
          <div className="rounded-lg border border-border p-3 text-sm">
            <p className="font-semibold">Registro de proveedores</p>
            {providers.isLoading ? (
              <p className="text-muted-foreground mt-1">Consultando fuentes configuradas...</p>
            ) : providers.isError ? (
              <p className="text-destructive mt-1">No se pudo consultar el registro de proveedores.</p>
            ) : providerRows.length === 0 ? (
              <p className="text-muted-foreground mt-1">
                Todavía no hay proveedores habilitados. Cada fuente deberá superar la revisión de cobertura, límites y autorización comercial antes de activarse.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {providerRows.map(provider => (
                  <div key={provider.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                    <div>
                      <p className="font-medium">{provider.name}</p>
                      <p className="text-xs text-muted-foreground">{statusLabel(provider.commercialStatus)} · {provider.supportsLive ? "Marcadores en directo" : "Sin directo"} · intervalo mínimo {provider.minPollIntervalSeconds}s</p>
                    </div>
                    <span className={provider.enabled ? "text-xs text-primary" : "text-xs text-muted-foreground"}>
                      {provider.enabled ? "Activo" : "Desactivado"}
                    </span>
                  </div>
                ))}
              </div>
            )}
            <Button className="mt-3" size="sm" variant="outline" onClick={() => providers.refetch()}>Actualizar estado</Button>
          </div>
        </section>

        <section className="space-y-3">
          <h2 className="font-bold">Deportes habilitados</h2>
          {isLoading ? (
            <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-16 animate-pulse" />)}</div>
          ) : sports.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-5 text-sm text-muted-foreground">No hay deportes registrados todavía.</div>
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
