import { useState } from "react";
import { useGetAdminWithdrawals, useReviewWithdrawal } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetAdminWithdrawalsQueryKey } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import AdminLayout from "./layout";

const STATUS_COLOR: Record<string, string> = {
  pending: "bg-yellow-400/20 text-yellow-400",
  completed: "bg-primary/20 text-primary",
  rejected: "bg-destructive/20 text-destructive",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  completed: "Completado",
  rejected: "Rechazado",
};

export default function AdminWithdrawals() {
  const [statusFilter, setStatusFilter] = useState("pending");
  const [page, setPage] = useState(1);
  const [note, setNote] = useState<Record<number, string>>({});
  const { data, isLoading, refetch } = useGetAdminWithdrawals({ status: statusFilter || undefined, page, limit: 20 } as any);
  const reviewWithdrawal = useReviewWithdrawal();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const withdrawals = (data as any)?.data ?? [];
  const total = (data as any)?.total ?? 0;
  const totalPages = Math.ceil(total / 20);

  const handle = async (id: number, action: "completed" | "rejected", adminNote?: string) => {
    try {
      const result: any = await reviewWithdrawal.mutateAsync({
        id,
        data: { action, adminNotes: adminNote },
      });
      await Promise.all([
        refetch(),
        queryClient.invalidateQueries({ queryKey: getGetAdminWithdrawalsQueryKey() }),
      ]);

      if (result?.approvalState === "awaiting_second_approval") {
        toast({
          title: "Primera aprobación registrada",
          description: result.message ?? "Un segundo administrador debe completar el retiro.",
        });
      } else {
        toast({ title: action === "completed" ? "Retiro completado" : "Retiro rechazado" });
      }
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error ?? "No se pudo procesar el retiro.", variant: "destructive" });
    }
  };

  const formatDate = (d: string) => new Date(d).toLocaleDateString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <AdminLayout>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-black">Retiros</h1>
          <span className="text-sm text-muted-foreground">{total} total</span>
        </div>

        <div className="flex gap-2 flex-wrap">
          {[{ v: "pending", l: "Pendientes" }, { v: "completed", l: "Completados" }, { v: "rejected", l: "Rechazados" }, { v: "", l: "Todos" }].map(f => (
            <button key={f.v} onClick={() => { setStatusFilter(f.v); setPage(1); }}
              className={cn("px-3 py-1.5 rounded-full text-xs font-medium transition-colors", statusFilter === f.v ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground")}>
              {f.l}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {isLoading && Array.from({ length: 5 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-24 animate-pulse" />)}
          {withdrawals.map((w: any) => (
            <div key={w.id} className="bg-card border border-border rounded-lg p-4">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <p className="font-semibold">{w.user?.name} <span className="text-muted-foreground font-normal text-sm">(@{w.user?.username})</span></p>
                  <p className="text-xs text-muted-foreground">{w.method} · A: {w.toPhone} · {w.holderName}</p>
                  <p className="text-xs text-muted-foreground">{formatDate(w.createdAt)}</p>
                </div>
                <div className="text-right ml-4">
                  <div className="space-y-0.5">
                    <p className="text-xl font-black text-destructive">{Number(w.amount).toFixed(2)} CUP</p>
                    <p className="text-[11px] text-muted-foreground">Comisión ({Number(w.feePercent ?? 0)}%): {Number(w.feeAmount ?? 0).toFixed(2)} CUP</p>
                    <p className="text-xs font-semibold text-primary">A pagar: {Number(w.netAmount ?? w.amount).toFixed(2)} CUP</p>
                  </div>
                  <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full", STATUS_COLOR[w.status] ?? "bg-muted")}>{STATUS_LABEL[w.status] ?? w.status}</span>
                </div>
              </div>
              {w.notes && <p className="text-xs text-muted-foreground italic mb-2">"{w.notes}"</p>}
              {w.status === "pending" && (
                <div className="mt-3 pt-3 border-t border-border space-y-2">
                  {w.secondApprovalRequired && w.reviewedBy && !w.secondApprovedBy && (
                    <p className="text-xs text-amber-500">
                      Primera aprobación registrada. Se requiere un administrador diferente para completar este retiro.
                    </p>
                  )}
                  <div className="flex items-center gap-2">
                    <Input placeholder="Nota administrativa (opcional)" className="h-8 text-xs flex-1" value={note[w.id] ?? ""} onChange={e => setNote(n => ({ ...n, [w.id]: e.target.value }))} />
                    <Button size="sm" className="h-8 text-xs" onClick={() => handle(w.id, "completed", note[w.id])} disabled={reviewWithdrawal.isPending}>
                      Aprobar y completar
                    </Button>
                    <Button size="sm" variant="destructive" className="h-8 text-xs" onClick={() => handle(w.id, "rejected", note[w.id])} disabled={reviewWithdrawal.isPending}>Rechazar</Button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {!isLoading && withdrawals.length === 0 && <p className="text-center py-8 text-muted-foreground text-sm">No hay retiros</p>}
        </div>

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
