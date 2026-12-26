import { useState } from "react";
import { useGetAdminBets } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import AdminLayout from "./layout";

const STATUS_COLOR: Record<string, string> = {
  pending: "bg-yellow-400/20 text-yellow-400",
  won: "bg-primary/20 text-primary",
  lost: "bg-destructive/20 text-destructive",
  cancelled: "bg-muted text-muted-foreground",
  cashed_out: "bg-blue-400/20 text-blue-400",
};

export default function AdminBets() {
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const { data, isLoading } = useGetAdminBets({ status: statusFilter || undefined, page, limit: 20 });

  const bets = (data as any)?.data ?? [];
  const total = (data as any)?.total ?? 0;
  const totalPages = Math.ceil(total / 20);

  const formatDate = (d: string) => new Date(d).toLocaleDateString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-black">Apuestas</h1>
          <span className="text-sm text-muted-foreground">{total} total</span>
        </div>

        <div className="flex gap-2 flex-wrap">
          {[{ v: "", l: "Todas" }, { v: "pending", l: "Pendientes" }, { v: "won", l: "Ganadas" }, { v: "lost", l: "Perdidas" }, { v: "cancelled", l: "Canceladas" }].map(f => (
            <button key={f.v} onClick={() => { setStatusFilter(f.v); setPage(1); }}
              className={cn("px-3 py-1.5 rounded-full text-xs font-medium transition-colors", statusFilter === f.v ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground")}>
              {f.l}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-2">{Array.from({ length: 8 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-16 animate-pulse" />)}</div>
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border">
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="px-4 py-3 font-medium">ID</th>
                    <th className="px-4 py-3 font-medium">Usuario</th>
                    <th className="px-4 py-3 font-medium">Tipo</th>
                    <th className="px-4 py-3 font-medium">Monto</th>
                    <th className="px-4 py-3 font-medium">Cuota</th>
                    <th className="px-4 py-3 font-medium">Potencial</th>
                    <th className="px-4 py-3 font-medium">Estado</th>
                    <th className="px-4 py-3 font-medium">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bets.map((bet: any) => (
                    <tr key={bet.id} className="hover:bg-muted/30">
                      <td className="px-4 py-3 text-muted-foreground text-xs">#{bet.id}</td>
                      <td className="px-4 py-3">
                        <p className="font-medium">{bet.user?.name}</p>
                        <p className="text-xs text-muted-foreground">@{bet.user?.username}</p>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground capitalize">{bet.type}</td>
                      <td className="px-4 py-3 font-bold">${Number(bet.amount).toFixed(2)}</td>
                      <td className="px-4 py-3 font-mono text-primary">{Number(bet.totalOdds).toFixed(2)}x</td>
                      <td className="px-4 py-3">${Number(bet.potentialWin).toFixed(2)}</td>
                      <td className="px-4 py-3">
                        <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", STATUS_COLOR[bet.status] ?? "bg-muted")}>{bet.status}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">{formatDate(bet.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!isLoading && bets.length === 0 && <p className="text-center py-8 text-muted-foreground text-sm">No hay apuestas</p>}

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40">Anterior</button>
            <span className="text-xs text-muted-foreground">Pagina {page} de {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40">Siguiente</button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
