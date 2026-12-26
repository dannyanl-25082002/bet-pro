import { Link } from "wouter";
import Layout from "@/components/layout";
import { useGetWallet, useGetWalletHistory } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { ArrowDownLeft, ArrowUpRight, Trophy, Minus, Plus, Wallet as WalletIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import ErrorState from "@/components/error-state";

const TX_ICONS: Record<string, any> = {
  deposit: { icon: ArrowDownLeft, color: "text-primary", label: "Deposito" },
  withdrawal: { icon: ArrowUpRight, color: "text-destructive", label: "Retiro" },
  bet: { icon: Minus, color: "text-yellow-400", label: "Apuesta" },
  win: { icon: Trophy, color: "text-primary", label: "Ganancia" },
  refund: { icon: Plus, color: "text-blue-400", label: "Reembolso" },
  adjustment: { icon: Plus, color: "text-muted-foreground", label: "Ajuste" },
};

export default function WalletPage() {
  const { data: wallet, isError, refetch } = useGetWallet();
  const { data: historyData } = useGetWalletHistory({ limit: 20 });

  const w = wallet as any;
  const history = (historyData as any)?.data ?? [];
  const formatDate = (d: string) => new Date(d).toLocaleDateString("es-CU", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        <h1 className="text-2xl font-black">Mi Billetera</h1>
        {isError && !wallet && <ErrorState message="No se pudo cargar tu billetera." onRetry={() => refetch()} />}

        {/* Balance cards */}
        <div className="bg-gradient-to-br from-primary/20 to-background border border-primary/30 rounded-xl p-6">
          <div className="flex items-center gap-2 mb-1">
            <WalletIcon className="w-4 h-4 text-primary" />
            <span className="text-sm text-muted-foreground font-medium">Saldo disponible</span>
          </div>
          <p className="text-4xl font-black text-primary">${Number(w?.balance ?? 0).toFixed(2)}</p>
          {w?.retainedBalance > 0 && (
            <p className="text-xs text-muted-foreground mt-1">En retencion: ${Number(w.retainedBalance).toFixed(2)}</p>
          )}
          <div className="flex gap-3 mt-4">
            <Link href="/deposit"><Button size="sm" className="flex-1">Depositar</Button></Link>
            <Link href="/withdraw"><Button size="sm" variant="outline" className="flex-1">Retirar</Button></Link>
          </div>
        </div>

        {Array.isArray(w?.paymentBalances) && w.paymentBalances.length > 0 && (
          <div className="bg-card border border-border rounded-xl p-4 space-y-3">
            <div><h2 className="font-bold text-sm">Saldo por método de origen</h2><p className="text-xs text-muted-foreground mt-1">Cada saldo solo puede retirarse usando su método correspondiente.</p></div>
            <div className="grid grid-cols-2 gap-2">
              {w.paymentBalances.map((item: any) => <div key={item.method} className="rounded-lg border border-border p-3"><p className="text-xs text-muted-foreground">{item.method === "saldo_movil" ? "Saldo Móvil" : item.method === "transfermovil" ? "Transfermóvil" : item.method === "enzona" ? "EnZona" : "Cripto"}</p><p className="font-bold text-sm">${Number(item.availableBalance).toFixed(2)}</p></div>)}
            </div>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 gap-3">
          {[
            { label: "Total depositado", value: w?.totalDeposited ?? 0, color: "text-primary", icon: ArrowDownLeft },
            { label: "Total retirado", value: w?.totalWithdrawn ?? 0, color: "text-destructive", icon: ArrowUpRight },
            { label: "Ganancias", value: w?.totalWon ?? 0, color: "text-primary", icon: Trophy },
            { label: "En apuestas", value: w?.totalLost ?? 0, color: "text-yellow-400", icon: Minus },
          ].map(stat => {
            const Icon = stat.icon;
            return (
              <div key={stat.label} className="bg-card border border-border rounded-lg p-3">
                <div className="flex items-center gap-1.5 mb-1">
                  <Icon className={cn("w-3.5 h-3.5", stat.color)} />
                  <span className="text-xs text-muted-foreground">{stat.label}</span>
                </div>
                <p className={cn("text-lg font-bold", stat.color)}>${Number(stat.value).toFixed(2)}</p>
              </div>
            );
          })}
        </div>

        {/* Transaction history */}
        <div>
          <h2 className="text-base font-bold mb-3">Historial de movimientos</h2>
          <div className="space-y-2">
            {history.map((tx: any) => {
              const config = TX_ICONS[tx.type] ?? TX_ICONS.adjustment;
              const Icon = config.icon;
              return (
                <div key={tx.id} className="flex items-center gap-3 bg-card border border-border rounded-lg p-3">
                  <div className={cn("w-8 h-8 rounded-full bg-muted flex items-center justify-center flex-shrink-0")}>
                    <Icon className={cn("w-4 h-4", config.color)} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{tx.description}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(tx.createdAt)}</p>
                  </div>
                  <p className={cn("font-bold text-sm flex-shrink-0", Number(tx.amount) >= 0 ? "text-primary" : "text-destructive")}>
                    {Number(tx.amount) >= 0 ? "+" : ""}${Number(tx.amount).toFixed(2)}
                  </p>
                </div>
              );
            })}
          </div>
          {history.length === 0 && <p className="text-center text-muted-foreground text-sm py-8">No hay movimientos aun</p>}
        </div>
      </div>
    </Layout>
  );
}
