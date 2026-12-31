import { useState } from "react";
import Layout from "@/components/layout";
import { useGetBets, useGetBetStats } from "@workspace/api-client-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import ErrorState from "@/components/error-state";
import CashoutAction from "@/components/cashout-action";
import PromotionsBanner from "@/components/promotions-banner";
import { TrendingUp, TrendingDown, Clock, CheckCircle, XCircle, Share2, Copy } from "lucide-react";

const STATUS_CONFIG: Record<string, { label: string; color: string; icon: React.ComponentType<any> }> = {
  pending: { label: "Pendiente", color: "text-yellow-400", icon: Clock },
  won: { label: "Ganada", color: "text-primary", icon: CheckCircle },
  lost: { label: "Perdida", color: "text-destructive", icon: XCircle },
  cancelled: { label: "Cancelada", color: "text-muted-foreground", icon: XCircle },
  cashed_out: { label: "Cobrada", color: "text-blue-400", icon: CheckCircle },
};


function ShareTicket({ betId }: { betId: number }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const create = async () => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/bets/${betId}/share`, { method: "POST", credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No se pudo compartir");
      setCode(data.code);
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo compartir"); }
    finally { setBusy(false); }
  };
  const copy = async () => {
    if (!code) return;
    const url = `${window.location.origin}/shared-bets/${code}`;
    try { await navigator.clipboard.writeText(url); } catch { setError("No se pudo copiar. Código: " + code); }
  };
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" onClick={create} disabled={busy} className="inline-flex items-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"><Share2 className="w-3.5 h-3.5"/>{busy ? "Generando..." : "Compartir ticket"}</button>
    {code && <><span className="font-mono text-xs font-bold">{code}</span><button type="button" onClick={copy} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-primary"><Copy className="w-3.5 h-3.5"/>Copiar enlace</button></>}
    {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
  </div>;
}

export default function BetsPage() {
  const [filter, setFilter] = useState("");
  const { data: betsData, isLoading, isError, refetch } = useGetBets(
    { status: (filter || undefined) as any, limit: 100 },
    { query: { refetchInterval: 15000, refetchOnWindowFocus: true } } as any,
  );
  const { data: stats, refetch: refetchStats } = useGetBetStats();

  const bets = (betsData as any)?.data ?? [];
  const betStats = stats as any;

  const formatDate = (d: string) => new Date(d).toLocaleDateString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <Layout>
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
        <h1 className="text-2xl font-black">Mis Apuestas</h1>
        {isError && !betsData && <ErrorState message="No se pudieron cargar tus apuestas." onRetry={() => refetch()} />}

        {/* Stats */}
        {betStats && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: "Apuestas", value: betStats.totalBets ?? 0, color: "text-foreground" },
              { label: "Pendientes", value: betStats.totalPending ?? 0, color: "text-yellow-400" },
              { label: "Ganadas", value: betStats.totalWon ?? 0, color: "text-primary" },
              { label: "Perdidas", value: betStats.totalLost ?? 0, color: "text-destructive" },
              { label: "Cash Out", value: betStats.totalCashedOut ?? 0, color: "text-blue-400" },
              { label: "Win rate", value: `${Number(betStats.winRate ?? 0).toFixed(1)}%`, color: "text-primary" },
              { label: "Total apostado", value: `${Number(betStats.totalAmountBet ?? 0).toFixed(2)}`, color: "text-foreground" },
              { label: "Cobrado por Cash Out", value: `${Number(betStats.totalCashoutAmount ?? 0).toFixed(2)}`, color: "text-blue-400" },
            ].map(stat => (
              <div key={stat.label} className="bg-card border border-border rounded-lg p-3 text-center">
                <p className={cn("text-xl sm:text-2xl font-black", stat.color)}>{stat.value}</p>
                <p className="text-xs text-muted-foreground mt-0.5">{stat.label}</p>
              </div>
            ))}
          </div>
        )}

        <PromotionsBanner />

        {/* Filter */}
        <div className="flex gap-2 flex-wrap">
          {[{ value: "", label: "Todas" }, { value: "pending", label: "Pendientes" }, { value: "won", label: "Ganadas" }, { value: "lost", label: "Perdidas" }].map(f => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              className={cn("px-3 py-1 rounded-full text-xs font-medium transition-colors", filter === f.value ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground hover:text-foreground")}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* Bets list */}
        {isLoading && <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-lg h-20 animate-pulse" />)}</div>}

        <div className="space-y-3">
          {bets.map((bet: any) => {
            const status = STATUS_CONFIG[bet.status] ?? STATUS_CONFIG.pending;
            const StatusIcon = status.icon;
            return (
              <article key={bet.id} className="bg-card border border-border rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <StatusIcon className={cn("w-4 h-4", status.color)} />
                    <span className={cn("text-xs font-semibold", status.color)}>{status.label}</span>
                    <span className="text-xs text-muted-foreground">#{bet.id}</span>
                  </div>
                  <span className="text-xs text-muted-foreground">{formatDate(bet.createdAt)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm text-muted-foreground">Monto apostado</p>
                    <p className="font-bold">${Number(bet.amount).toFixed(2)}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm text-muted-foreground">Cuota total</p>
                    <p className="font-bold text-primary">{Number(bet.totalOdds).toFixed(2)}x</p>
                  </div>
                  <div className="text-right">
                    {bet.status === "won" || bet.status === "cashed_out" ? (
                      <>
                        <p className="text-sm text-muted-foreground">{bet.status === "cashed_out" ? "Cash Out" : "Ganado"}</p>
                        <p className="font-bold text-primary">${Number(bet.actualWin).toFixed(2)}</p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm text-muted-foreground">Potencial</p>
                        <p className="font-bold">${Number(bet.potentialWin).toFixed(2)}</p>
                      </>
                    )}
                  </div>
                </div>
                <div className="border-t border-border pt-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                      Ticket {bet.type === "combined" ? "combinado" : "simple"} · {bet.selections?.length ?? 0} selección(es)
                    </p>
                    <span className="text-xs text-muted-foreground">Comprobante #{bet.id}</span>
                  </div>
                  {(bet.selections ?? []).map((selection: any, index: number) => (
                    <div key={selection.id ?? `${bet.id}-${index}`} className="rounded-md bg-secondary/50 p-3">
                      <p className="text-sm font-semibold break-words">{selection.eventName || "Evento"}</p>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-muted-foreground">{selection.marketName || "Mercado"} · {selection.oddsLabel || "Selección"}</span>
                        <span className="font-bold text-primary">{Number(selection.oddsValue).toFixed(2)}x</span>
                      </div>
                    </div>
                  ))}
                  {(!bet.selections || bet.selections.length === 0) && (
                    <p className="text-xs text-muted-foreground">No hay detalles de selecciones disponibles para este registro.</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">{bet.status === "pending" && <CashoutAction betId={bet.id} onDone={() => { void refetch(); void refetchStats(); }} />}<ShareTicket betId={bet.id} /></div>
              </article>
            );
          })}
        </div>

        {!isLoading && bets.length === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <TrendingUp className="w-12 h-12 mx-auto mb-3 opacity-30" />
            <p className="font-semibold">No tienes apuestas aun</p>
            <p className="text-sm mt-1">Haz tu primera apuesta desde cualquier evento</p>
          </div>
        )}
      </div>
    </Layout>
  );
}
