import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";
import { ClipboardCheck } from "lucide-react";

interface PendingSelection {
  id: number;
  betId: number;
  eventName: string;
  marketName: string;
  oddsLabel: string;
  oddsValue: number;
  homeScore: number | null;
  awayScore: number | null;
  stake: number;
  betType: string;
}

interface PendingResponse {
  data: PendingSelection[];
  total: number;
  page: number;
  limit: number;
}

const OUTCOMES = [
  { status: "won", label: "Ganada", confirm: "ganada" },
  { status: "lost", label: "Perdida", confirm: "perdida" },
  { status: "cancelled", label: "Anular", confirm: "anulada (se devuelve)" },
] as const;

export default function AdminManualResolution() {
  const [page, setPage] = useState(1);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const queryKey = ["admin-pending-selections", page];

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => customFetch<PendingResponse>(`/api/admin/pending-selections?page=${page}&limit=20`),
  });

  const resolve = useMutation({
    mutationFn: ({ id, status }: { id: number; status: string }) =>
      customFetch(`/api/events/selections/${id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-pending-selections"] });
      toast({ title: "Selección resuelta" });
    },
    onError: (err: any) => toast({ title: "Error", description: err?.data?.error || "No se pudo resolver la selección", variant: "destructive" }),
  });

  const handle = (item: PendingSelection, outcome: (typeof OUTCOMES)[number]) => {
    const ok = window.confirm(`Marcar como ${outcome.confirm}:\n${item.eventName}\n${item.marketName}: ${item.oddsLabel}\nApuesta #${item.betId}`);
    if (ok) resolve.mutate({ id: item.id, status: outcome.status });
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <AdminLayout>
      <div className="max-w-4xl space-y-6">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-5 h-5 text-primary" />
            <h1 className="text-2xl font-black">Resolución manual</h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            Selecciones de eventos ya liquidados que el sistema no pudo decidir solo (mercados especiales o etiquetas ambiguas). Al resolverlas se liquida la apuesta completa.
          </p>
        </div>

        {isLoading && <p className="text-sm text-muted-foreground">Cargando...</p>}
        {isError && <p className="text-sm text-destructive">No se pudo cargar la lista.</p>}
        {data && data.data.length === 0 && (
          <div className="bg-card border border-border rounded-xl p-8 text-center text-sm text-muted-foreground">No hay selecciones pendientes de resolver.</div>
        )}

        <div className="space-y-3">
          {data?.data.map(item => (
            <div key={item.id} className="bg-card border border-border rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{item.eventName}</p>
                  <p className="text-xs text-muted-foreground">
                    Resultado: {item.homeScore ?? "-"} - {item.awayScore ?? "-"} · Apuesta #{item.betId} ({item.betType === "single" ? "simple" : "combinada"}) · Monto ${item.stake.toFixed(2)}
                  </p>
                </div>
                <p className="text-sm font-bold text-primary">@{item.oddsValue.toFixed(2)}</p>
              </div>
              <p className="text-sm"><span className="text-muted-foreground">{item.marketName}:</span> <span className="font-medium">{item.oddsLabel}</span></p>
              <div className="flex flex-wrap gap-2">
                {OUTCOMES.map(outcome => (
                  <Button key={outcome.status} size="sm" variant={outcome.status === "lost" ? "destructive" : "outline"} disabled={resolve.isPending} onClick={() => handle(item, outcome)}>
                    {outcome.label}
                  </Button>
                ))}
              </div>
            </div>
          ))}
        </div>

        {data && totalPages > 1 && (
          <div className="flex items-center justify-between">
            <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Anterior</Button>
            <span className="text-xs text-muted-foreground">Página {page} de {totalPages}</span>
            <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Siguiente</Button>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
