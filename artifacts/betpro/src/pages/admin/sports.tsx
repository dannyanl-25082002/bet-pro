import { useGetSports, useUpdateSport } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";

export default function AdminSports() {
  const { data, isLoading, refetch } = useGetSports();
  const updateSport = useUpdateSport();
  const { toast } = useToast();

  const sports = Array.isArray(data) ? data : [];

  const handleToggle = async (sport: any) => {
    try {
      await updateSport.mutateAsync({ id: sport.id, data: { isActive: !sport.isActive } });
      refetch();
      toast({ title: "Deporte actualizado" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-4">
        <h1 className="text-2xl font-black">Deportes</h1>

        {isLoading ? (
          <div className="space-y-2">{Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-16 animate-pulse" />)}</div>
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
                    <td className="px-4 py-3">
                      <span className="text-lg mr-2">{sport.icon}</span>
                      <span className="font-medium">{sport.name}</span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground font-mono text-xs">{sport.slug}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${sport.isActive ? "bg-primary/20 text-primary" : "bg-destructive/20 text-destructive"}`}>
                        {sport.isActive ? "Activo" : "Inactivo"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => handleToggle(sport)} disabled={updateSport.isPending}>
                        {sport.isActive ? "Desactivar" : "Activar"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
