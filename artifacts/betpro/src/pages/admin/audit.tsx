import { useState } from "react";
import { useGetAuditLog } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import AdminLayout from "./layout";

const ACTION_COLOR: Record<string, string> = {
  login: "text-blue-400",
  logout: "text-muted-foreground",
  bet_placed: "text-primary",
  bet_won: "text-primary",
  bet_lost: "text-destructive",
  deposit_created: "text-yellow-400",
  deposit_approved: "text-primary",
  deposit_rejected: "text-destructive",
  withdrawal_created: "text-orange-400",
  withdrawal_paid: "text-primary",
  withdrawal_rejected: "text-destructive",
  balance_adjusted: "text-purple-400",
  status_changed: "text-orange-400",
};

export default function AdminAudit() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useGetAuditLog({ page, limit: 30 } as any);

  const logs = (data as any)?.data ?? [];
  const total = (data as any)?.total ?? 0;
  const totalPages = Math.ceil(total / 30);

  const formatDate = (d: string) => new Date(d).toLocaleString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-black">Auditoria</h1>
          <span className="text-sm text-muted-foreground">{total} registros</span>
        </div>

        {isLoading && <div className="space-y-2">{Array.from({ length: 10 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-14 animate-pulse" />)}</div>}

        <div className="space-y-1.5">
          {logs.map((log: any) => (
            <div key={log.id} className="bg-card border border-border rounded-lg px-4 py-2.5 flex items-start gap-3">
              <span className={cn("text-xs font-bold font-mono mt-0.5 flex-shrink-0 min-w-[120px]", ACTION_COLOR[log.action] ?? "text-muted-foreground")}>
                {log.action}
              </span>
              <div className="flex-1 min-w-0">
                <p className="text-sm truncate">
                  {log.user ? <span className="font-medium">{log.user.name} </span> : null}
                  <span className="text-muted-foreground text-xs">{log.description}</span>
                </p>
              </div>
              <span className="text-xs text-muted-foreground flex-shrink-0">{formatDate(log.createdAt)}</span>
            </div>
          ))}
        </div>

        {!isLoading && logs.length === 0 && <p className="text-center py-8 text-muted-foreground text-sm">No hay registros de auditoria</p>}

        {totalPages > 1 && (
          <div className="flex items-center justify-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40 hover:bg-muted">Anterior</button>
            <span className="text-xs text-muted-foreground">Pagina {page} de {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} className="px-3 py-1.5 text-xs rounded border border-border disabled:opacity-40 hover:bg-muted">Siguiente</button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
