import { Link } from "wouter";
import Layout from "@/components/layout";
import { useGetWallet, useGetBets, useGetBetStats } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { ArrowDownLeft, ArrowUpRight, BarChart3, Clock3, Ticket, Trophy, Wallet, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import ErrorState from "@/components/error-state";

const statusLabels: Record<string, string> = {
  pending: "Activa", won: "Ganada", lost: "Perdida", cancelled: "Anulada", cashed_out: "Cobrada",
};
const statusStyles: Record<string, string> = {
  pending: "text-amber-500 bg-amber-500/10", won: "text-emerald-500 bg-emerald-500/10",
  lost: "text-destructive bg-destructive/10", cancelled: "text-muted-foreground bg-muted",
  cashed_out: "text-sky-500 bg-sky-500/10",
};
const money = (value: unknown) => Number(value ?? 0).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function DashboardPage() {
  const walletQuery = useGetWallet();
  const betsQuery = useGetBets({ limit: 5 });
  const statsQuery = useGetBetStats();
  const wallet = walletQuery.data as any;
  const bets = (betsQuery.data as any)?.data ?? [];
  const stats = statsQuery.data as any;
  const pending = Number(stats?.totalPending ?? 0);
  const net = Number(wallet?.totalWon ?? 0) - Number(wallet?.totalLost ?? 0);

  return <Layout>
    <main className="max-w-6xl mx-auto px-4 py-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs uppercase tracking-wider text-primary font-bold">Mi cuenta</p><h1 className="text-2xl sm:text-3xl font-black">Panel de usuario</h1><p className="text-sm text-muted-foreground mt-1">Resumen de tu actividad y tus apuestas.</p></div>
        <Link href="/bets"><Button variant="outline" className="gap-2">Todas mis apuestas <ChevronRight className="w-4 h-4"/></Button></Link>
      </div>
      {walletQuery.isError && !wallet && <ErrorState message="No se pudo cargar el resumen de tu billetera." onRetry={() => void walletQuery.refetch()}/>}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <article className="rounded-xl border border-primary/30 bg-primary/5 p-4">
          <div className="flex items-center gap-2 text-sm text-muted-foreground"><Wallet className="w-4 h-4 text-primary"/>Saldo disponible</div>
          <p className="text-3xl font-black mt-3">${money(wallet?.balance)}</p>
          <Link href="/wallet" className="text-xs text-primary inline-flex items-center gap-1 mt-3">Ver billetera <ChevronRight className="w-3 h-3"/></Link>
        </article>
        {[
          { label: "Apuestas activas", value: pending, icon: Clock3, hint: "Pendientes de resolución" },
          { label: "Apuestas ganadas", value: stats?.totalWon ?? 0, icon: Trophy, hint: "Resultados confirmados" },
          { label: "Beneficio neto", value: `${net < 0 ? "-" : ""}$${money(Math.abs(net))}`, icon: BarChart3, hint: "Ganancias menos pérdidas", tone: net >= 0 ? "text-emerald-500" : "text-destructive" },
        ].map((item) => { const Icon = item.icon; return <article key={item.label} className="rounded-xl border border-border bg-card p-4"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="w-4 h-4"/>{item.label}</div><p className={cn("text-3xl font-black mt-3", item.tone)}>{item.value}</p><p className="text-xs text-muted-foreground mt-3">{item.hint}</p></article>; })}
      </section>
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          {label:"Total apostado",value:`$${money(stats?.totalAmountBet)}`},
          {label:"Retornos ganados",value:`$${money(stats?.totalAmountWon)}`},
          {label:"Porcentaje de aciertos",value:`${Number(stats?.winRate ?? 0).toFixed(1)}%`},
          {label:"Total de apuestas",value:Number(stats?.totalBets ?? 0)},
        ].map(x=><div key={x.label} className="rounded-lg border border-border bg-card p-3"><p className="text-xs text-muted-foreground">{x.label}</p><p className="text-xl font-bold mt-1 tabular-nums">{x.value}</p></div>)}
      </section>
      <section className="rounded-xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between gap-3 p-4 border-b border-border"><div><h2 className="font-bold">Actividad reciente</h2><p className="text-xs text-muted-foreground mt-1">Tus últimas apuestas registradas</p></div><Link href="/bets" className="text-xs text-primary">Ver historial</Link></div>
        {betsQuery.isLoading ? <div className="p-6 text-sm text-muted-foreground">Cargando apuestas...</div> : bets.length ? <div className="divide-y divide-border">{bets.map((bet:any)=><div key={bet.id} className="p-4 flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="font-semibold text-sm">Apuesta #{bet.id} · {bet.type === "combined" ? "Combinada" : "Simple"}</p><p className="text-xs text-muted-foreground mt-1">{new Date(bet.createdAt).toLocaleString("es-CU")} · Cuota {Number(bet.totalOdds).toFixed(2)}</p></div><div className="flex items-center gap-3"><div className="text-right"><p className="font-bold text-sm">${money(bet.amount)}</p><p className="text-[11px] text-muted-foreground">Importe</p></div><span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold",statusStyles[bet.status] ?? "bg-muted")}>{statusLabels[bet.status] ?? bet.status}</span></div></div>)}</div> : <div className="p-8 text-center"><Ticket className="w-8 h-8 mx-auto text-muted-foreground/50"/><p className="font-semibold mt-2">Todavía no tienes apuestas</p><p className="text-sm text-muted-foreground mt-1">Cuando realices una apuesta, aparecerá aquí.</p><Link href="/"><Button className="mt-4">Explorar eventos</Button></Link></div>}
      </section>
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Link href="/deposit" className="rounded-lg border border-border bg-card p-4 flex items-center gap-3 hover:border-primary/50"><ArrowDownLeft className="w-5 h-5 text-primary"/><div><p className="font-semibold text-sm">Solicitar depósito</p><p className="text-xs text-muted-foreground">Añadir saldo a tu cuenta</p></div></Link>
        <Link href="/withdraw" className="rounded-lg border border-border bg-card p-4 flex items-center gap-3 hover:border-primary/50"><ArrowUpRight className="w-5 h-5 text-primary"/><div><p className="font-semibold text-sm">Solicitar retiro</p><p className="text-xs text-muted-foreground">Consultar opciones de retiro</p></div></Link>
        <Link href="/profile" className="rounded-lg border border-border bg-card p-4 flex items-center gap-3 hover:border-primary/50"><Wallet className="w-5 h-5 text-primary"/><div><p className="font-semibold text-sm">Perfil y seguridad</p><p className="text-xs text-muted-foreground">Datos, sesiones y controles</p></div></Link>
      </section>
      <p className="text-[11px] text-muted-foreground">Las estadísticas se calculan con los registros de tu cuenta. Las apuestas pendientes no se contabilizan como ganancias ni pérdidas.</p>
    </main>
  </Layout>;
}
