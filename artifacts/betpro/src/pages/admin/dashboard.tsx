import { Link } from "wouter";
import { useGetAdminDashboard } from "@workspace/api-client-react";
import { Users, TrendingUp, Wallet, ArrowDownLeft, ArrowUpRight, Activity } from "lucide-react";
import AdminLayout from "./layout";

export default function AdminDashboard() {
  const { data, isLoading } = useGetAdminDashboard();
  const d = data as any;

  const stats = [
    { label: "Usuarios", value: d?.totalUsers, icon: Users, color: "text-blue-400", href: "/admin/users" },
    { label: "Apuestas activas", value: d?.activeBets, icon: TrendingUp, color: "text-primary", href: "/admin/bets" },
    { label: "Depositos pendientes", value: d?.pendingDeposits, icon: ArrowDownLeft, color: "text-yellow-400", href: "/admin/deposits" },
    { label: "Retiros pendientes", value: d?.pendingWithdrawals, icon: ArrowUpRight, color: "text-orange-400", href: "/admin/withdrawals" },
    { label: "Ingresos hoy (CUP)", value: d?.todayRevenue != null ? `$${Number(d.todayRevenue).toFixed(2)}` : "-", icon: Wallet, color: "text-primary", href: "/admin/reports" },
    { label: "Eventos activos", value: d?.activeEvents, icon: Activity, color: "text-purple-400", href: "/admin/events" },
  ];

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-black">Panel de Control</h1>
          <p className="text-muted-foreground text-sm mt-1">Resumen de operaciones de BetPro</p>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-xl h-28 animate-pulse" />)}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            {stats.map(stat => {
              const Icon = stat.icon;
              return (
                <Link key={stat.label} href={stat.href}>
                  <div className="bg-card border border-border rounded-xl p-4 cursor-pointer hover:border-primary/40 transition-colors">
                    <div className="flex items-center gap-2 mb-3">
                      <Icon className={`w-4 h-4 ${stat.color}`} />
                      <span className="text-xs text-muted-foreground">{stat.label}</span>
                    </div>
                    <p className={`text-3xl font-black ${stat.color}`}>{stat.value ?? "-"}</p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

        {/* Recent activity */}
        {d?.recentBets && d.recentBets.length > 0 && (
          <div>
            <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Apuestas recientes</h2>
            <div className="space-y-2">
              {d.recentBets.slice(0, 5).map((bet: any) => (
                <div key={bet.id} className="bg-card border border-border rounded-lg p-3 flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Apuesta #{bet.id}</span>
                  <span className="font-bold">${Number(bet.amount).toFixed(2)}</span>
                  <span className={`text-xs font-semibold ${bet.status === "won" ? "text-primary" : bet.status === "lost" ? "text-destructive" : "text-yellow-400"}`}>{bet.status}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Quick links */}
        <div>
          <h2 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">Acciones rapidas</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { label: "Depositos", href: "/admin/deposits" },
              { label: "Retiros", href: "/admin/withdrawals" },
              { label: "Reportes", href: "/admin/reports" },
              { label: "Auditoria", href: "/admin/audit" },
            ].map(link => (
              <Link key={link.href} href={link.href}>
                <div className="bg-card border border-border rounded-lg p-3 text-center text-sm font-medium cursor-pointer hover:border-primary/40 hover:bg-primary/5 transition-colors">
                  {link.label}
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}
