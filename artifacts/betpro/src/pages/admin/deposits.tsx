import { useState } from "react";
import { useGetAdminDeposits, useReviewDeposit, useGetDeposit } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetAdminDepositsQueryKey } from "@workspace/api-client-react";
import { cn } from "@/lib/utils";
import AdminLayout from "./layout";
import { ImageIcon, X, CheckCircle2, XCircle, Clock, Info, ZoomIn } from "lucide-react";

const STATUS_COLOR: Record<string, string> = {
  pending: "bg-yellow-400/20 text-yellow-400 border-yellow-400/30",
  approved: "bg-primary/20 text-primary border-primary/30",
  rejected: "bg-destructive/20 text-destructive border-destructive/30",
  more_info: "bg-blue-400/20 text-blue-400 border-blue-400/30",
};

const STATUS_LABEL: Record<string, string> = {
  pending: "Pendiente",
  approved: "Aprobado",
  rejected: "Rechazado",
  more_info: "Más info",
};

const METHOD_LABEL: Record<string, string> = {
  transfermovil: "Transfermóvil",
  enzona: "EnZona",
  saldo_movil: "Saldo Móvil",
  crypto: "Cripto",
};

function ImageModal({ src, onClose }: { src: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4" onClick={onClose}>
      <div className="relative max-w-3xl w-full" onClick={e => e.stopPropagation()}>
        <button onClick={onClose} className="absolute -top-10 right-0 text-white hover:text-gray-300">
          <X className="w-6 h-6" />
        </button>
        <img src={src} alt="Comprobante" className="w-full rounded-lg max-h-[80vh] object-contain" />
      </div>
    </div>
  );
}

// El comprobante no viaja en el listado (pesa mucho): se descarga al pulsar "Ver comprobante".
function ProofViewer({ dep, onZoom }: { dep: any; onZoom: (src: string) => void }) {
  const [requested, setRequested] = useState(false);
  const { data, isLoading, isError } = useGetDeposit(dep.id, { query: { enabled: requested } as any });
  if (!dep.hasProof) {
    return (
      <div className="flex items-center gap-2 p-2 bg-muted/30 rounded text-xs text-muted-foreground">
        <ImageIcon className="w-3.5 h-3.5" />
        Sin comprobante adjunto
      </div>
    );
  }
  if (!requested) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setRequested(true)}>
        <ImageIcon className="w-3.5 h-3.5 mr-1" />
        Ver comprobante
      </Button>
    );
  }
  if (isLoading) return <p className="text-xs text-muted-foreground">Cargando comprobante...</p>;
  const src = (data as any)?.proofImageUrl as string | undefined;
  if (isError || !src) return <p className="text-xs text-destructive">No se pudo cargar el comprobante.</p>;
  return (
    <div className="relative group cursor-pointer" onClick={() => onZoom(src)}>
      <img src={src} alt="Comprobante" className="w-full max-h-48 object-contain rounded-lg border border-border bg-black/20" />
      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity rounded-lg flex items-center justify-center">
        <ZoomIn className="w-6 h-6 text-white" />
      </div>
    </div>
  );
}

export default function AdminDeposits() {
  const [statusFilter, setStatusFilter] = useState("pending");
  const [page, setPage] = useState(1);
  const [rejectNote, setRejectNote] = useState<Record<number, string>>({});
  const [zoomedImage, setZoomedImage] = useState<string | null>(null);
  const { data, isLoading, refetch } = useGetAdminDeposits({ status: statusFilter || undefined, page, limit: 20 } as any);
  const reviewDeposit = useReviewDeposit();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const deposits = (data as any)?.data ?? [];
  const total = (data as any)?.total ?? 0;
  const totalPages = Math.ceil(total / 20);

  const handle = async (id: number, action: string, adminNote?: string) => {
    try {
      await reviewDeposit.mutateAsync({ id, data: { action: action as any, adminNotes: adminNote } });
      refetch();
      queryClient.invalidateQueries({ queryKey: getGetAdminDepositsQueryKey() });
      toast({
        title: action === "approved" ? "✓ Depósito aprobado — saldo acreditado" : action === "rejected" ? "Depósito rechazado" : "Solicitud de más información enviada",
      });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  const formatDate = (d: string) => new Date(d).toLocaleDateString("es-CU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  const filters = [
    { value: "pending", label: "Pendientes", icon: Clock },
    { value: "approved", label: "Aprobados", icon: CheckCircle2 },
    { value: "rejected", label: "Rechazados", icon: XCircle },
    { value: "", label: "Todos", icon: null },
  ];

  return (
    <AdminLayout>
      {zoomedImage && <ImageModal src={zoomedImage} onClose={() => setZoomedImage(null)} />}

      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-black">Depósitos</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Revisa el comprobante y aprueba para acreditar el saldo</p>
          </div>
          <span className="text-sm text-muted-foreground">{total} total</span>
        </div>

        <div className="flex gap-2 flex-wrap">
          {filters.map(f => (
            <button key={f.value} onClick={() => { setStatusFilter(f.value); setPage(1); }}
              className={cn("px-3 py-1.5 rounded-full text-xs font-medium transition-colors flex items-center gap-1.5",
                statusFilter === f.value ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground")}>
              {f.icon && <f.icon className="w-3 h-3" />}
              {f.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <div className="space-y-3">{Array.from({ length: 5 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-32 animate-pulse" />)}</div>
        ) : (
          <div className="space-y-3">
            {deposits.map((dep: any) => (
              <div key={dep.id} className="bg-card border border-border rounded-xl p-4 space-y-3">

                {/* Header row */}
                <div className="flex items-start justify-between">
                  <div className="space-y-0.5">
                    <p className="font-semibold">{dep.user?.name}
                      <span className="text-muted-foreground font-normal text-sm ml-1">(@{dep.user?.username})</span>
                    </p>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                      <span className="font-medium text-foreground">{METHOD_LABEL[dep.method] ?? dep.method}</span>
                      <span>·</span>
                      <span>{formatDate(dep.createdAt)}</span>
                      {dep.reference && <><span>·</span><span>Ref: <span className="font-mono">{dep.reference}</span></span></>}
                      {dep.txHash && <><span>·</span><span className="font-mono text-yellow-400 truncate max-w-[120px]">{dep.txHash}</span></>}
                    </div>
                    {dep.fromPhone && (
                      <p className="text-xs text-muted-foreground">Desde: <span className="font-mono">{dep.fromPhone}</span></p>
                    )}
                    {dep.notes && <p className="text-xs text-muted-foreground italic">"{dep.notes}"</p>}
                  </div>
                  <div className="text-right flex-shrink-0 ml-4 space-y-1">
                    <div className="space-y-0.5">
                    <p className="text-2xl font-black text-primary">{Number(dep.amount).toFixed(2)} CUP</p>
                    <p className="text-[11px] text-muted-foreground">Comisión ({Number(dep.feePercent ?? 0)}%): {Number(dep.feeAmount ?? 0).toFixed(2)} CUP</p>
                    <p className="text-xs font-semibold text-primary">A acreditar: {Number(dep.netAmount ?? dep.amount).toFixed(2)} CUP</p>
                  </div>
                    <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full border", STATUS_COLOR[dep.status] ?? "bg-muted")}>
                      {STATUS_LABEL[dep.status] ?? dep.status}
                    </span>
                  </div>
                </div>

                {/* Proof image */}
                <ProofViewer dep={dep} onZoom={setZoomedImage} />

                {/* Admin notes if already reviewed */}
                {dep.adminNotes && (
                  <p className="text-xs bg-muted/30 rounded px-3 py-2">
                    <span className="font-medium">Nota admin:</span> {dep.adminNotes}
                  </p>
                )}

                {/* Action buttons for pending */}
                {dep.status === "pending" && (
                  <div className="space-y-2 pt-1 border-t border-border">
                    <Input
                      placeholder="Nota para el usuario (opcional para rechazo)"
                      className="h-8 text-xs"
                      value={rejectNote[dep.id] ?? ""}
                      onChange={e => setRejectNote(n => ({ ...n, [dep.id]: e.target.value }))}
                    />
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        className="flex-1 h-8 text-xs bg-primary hover:bg-primary/90"
                        onClick={() => handle(dep.id, "approved")}
                        disabled={reviewDeposit.isPending}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        Aprobar y acreditar saldo
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs border-blue-500/40 text-blue-400 hover:bg-blue-500/10"
                        onClick={() => handle(dep.id, "more_info", rejectNote[dep.id] || "Se requiere más información")}
                        disabled={reviewDeposit.isPending}
                      >
                        <Info className="w-3.5 h-3.5 mr-1" />
                        Más info
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        className="h-8 text-xs"
                        onClick={() => handle(dep.id, "rejected", rejectNote[dep.id])}
                        disabled={reviewDeposit.isPending}
                      >
                        <XCircle className="w-3.5 h-3.5 mr-1" />
                        Rechazar
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground text-center">
                      Al aprobar, el saldo se acreditará automáticamente en la cuenta del usuario
                    </p>
                  </div>
                )}
              </div>
            ))}
            {deposits.length === 0 && (
              <div className="text-center py-12 text-muted-foreground text-sm">
                <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-30" />
                No hay depósitos {statusFilter ? `con estado "${STATUS_LABEL[statusFilter]}"` : ""}
              </div>
            )}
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
