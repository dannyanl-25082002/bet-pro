import { Link } from "wouter";
import { useGetAdminDashboard } from "@workspace/api-client-react";
import { Users, TrendingUp, Wallet, ArrowDownLeft, ArrowUpRight, Activity, Settings, CalendarDays, FileText } from "lucide-react";
import AdminLayout from "./layout";

const money = (value: unknown) => `$${Number(value ?? 0).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dateTime = (value: string) => new Date(value).toLocaleString("es-CU", { dateStyle: "short", timeStyle: "short" });

export default function AdminDashboard() {
  const { data, isLoading, isError, refetch } = useGetAdminDashboard();
  const d = data as any;

  const stats = [
    { label: "Usuarios registrados", value: d?.totalUsers, icon: Users, color: "text-blue-400", href: "/admin/users" },
    { label: "Apuestas pendientes", value: d?.pendingBets, icon: TrendingUp, color: "text-primary", href: "/admin/bets" },
    { label: "Depósitos pendientes", value: d?.pendingDeposits, icon: ArrowDownLeft, color: "text-yellow-400", href: "/admin/deposits" },
    { label: "Retiros pendientes", value: d?.pendingWithdrawals, icon: ArrowUpRight, color: "text-orange-400", href: "/admin/withdrawals" },
    { label: "Depósitos aprobados (CUP)", value: money(d?.totalDeposits), icon: Wallet, color: "text-primary", href: "/admin/reports" },
    { label: "Retiros completados (CUP)", value: money(d?.totalWithdrawals), icon: ArrowUpRight, color: "text-muted-foreground", href: "/admin/reports" },
    { label: "Depósitos de hoy (CUP)", value: money(d?.todayDeposits), icon: CalendarDays, color: "text-primary", href: "/admin/deposits" },
    { label: "Retiros de hoy (CUP)", value: money(d?.todayWithdrawals), icon: CalendarDays, color: "text-muted-foreground", href: "/admin/withdrawals" },
  ];

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black">Panel de Control</h1>
            <p className="text-muted-foreground text-sm mt-1">Resumen de operaciones de BetPro en CUP.</p>
          </div>
          <button onClick={() => refetch()} className="text-xs border border-border rounded-lg px-3 py-2 hover:bg-muted/40">Actualizar datos</button>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-xl h-28 animate-pulse" />)}
          </div>
        ) : isError ? (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            No se pudo cargar el resumen administrativo. <button className="underline" onClick={() => refetch()}>Reintentar</button>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {stats.map(stat => {
              const Icon = stat.icon;
              return (
                <Link key={stat.label} href={stat.href}>
                  <div className="bg-card border border-border rounded-xl p-4 min-h-28 cursor-pointer hover:border-primary/40 transition-colors">
                    <div className="flex items-center gap-2 mb-3">
                      <Icon className={`w-4 h-4 ${stat.color}`} />
                      <span className="text-xs text-muted-foreground">{stat.label}</span>
                    </div>
                    <p className={`text-xl sm:text-2xl font-black tabular-nums ${stat.color}`}>{stat.value ?? 0}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        <section>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Accesos directos</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              { label: "Métodos de depósito", href: "/admin/payment-settings", icon: Settings },
              { label: "Deportes y sincronización", href: "/admin/sports", icon: Activity },
              { label: "Gestionar eventos", href: "/admin/events", icon: CalendarDays },
              { label: "Solicitudes de depósito", href: "/admin/deposits", icon: ArrowDownLeft },
              { label: "Solicitudes de retiro", href: "/admin/withdrawals", icon: ArrowUpRight },
              { label: "Auditoría", href: "/admin/audit", icon: FileText },
            ].map(link => {
              const Icon = link.icon;
              return (
                <Link key={link.href} href={link.href}>
                  <div className="bg-card border border-border rounded-lg p-3 flex items-center gap-2 text-sm font-medium cursor-pointer hover:border-primary/40 hover:bg-primary/5 transition-colors">
                    <Icon className="w-4 h-4 text-primary" />{link.label}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        {Array.isArray(d?.recentActivity) && d.recentActivity.length > 0 && (
          <section>
            <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Actividad administrativa reciente</h2>
            <div className="space-y-2">
              {d.recentActivity.slice(0, 8).map((entry: any) => (
                <div key={entry.id} className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-start justify-between gap-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-semibold">{String(entry.action).replaceAll("_", " ")}</p>
                    {entry.details && <p className="text-xs text-muted-foreground mt-1 break-words">{entry.details}</p>}
                  </div>
                  <span className="text-xs text-muted-foreground whitespace-nowrap">{dateTime(entry.createdAt)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </AdminLayout>
  );
}
