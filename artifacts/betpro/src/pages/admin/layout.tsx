import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { customFetch } from "@workspace/api-client-react";
import Navbar from "@/components/navbar";
import BetSlip from "@/components/betslip";
import { Users, UserCog, TrendingUp, ArrowDownLeft, ArrowUpRight, Activity, BarChart2, Settings, FileText, Shield, Home, Headset, SlidersHorizontal, LockKeyhole, ClipboardCheck, ShieldCheck, Gift } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { label: "Dashboard", href: "/admin", icon: Home, permission: "dashboard.view" },
  { label: "Usuarios", href: "/admin/users", icon: Users, permission: "users.read" },
  { label: "Administradores", href: "/admin/staff", icon: UserCog, permission: "admins.manage" },
  { label: "Eventos", href: "/admin/events", icon: Activity, permission: "events.manage" },
  { label: "Deportes y feed", href: "/admin/sports", icon: Activity, permission: "events.manage" },
  { label: "Apuestas", href: "/admin/bets", icon: TrendingUp, permission: "bets.read" },
  { label: "Resolver", href: "/admin/manual-resolution", icon: ClipboardCheck, permission: "bets.settle" },
  { label: "Depositos", href: "/admin/deposits", icon: ArrowDownLeft, permission: "finance.deposits.review" },
  { label: "Retiros", href: "/admin/withdrawals", icon: ArrowUpRight, permission: "finance.withdrawals.review" },
  { label: "Reportes", href: "/admin/reports", icon: BarChart2, permission: "reports.view" },
  { label: "Promociones", href: "/admin/promotions", icon: Gift, permission: "promotions.manage" },
  { label: "Métodos de pago", href: "/admin/payment-settings", icon: Settings, permission: "settings.manage" },
  { label: "Auditoria", href: "/admin/audit", icon: FileText, permission: "audit.view" },
  { label: "Controles", href: "/admin/betting-settings", icon: SlidersHorizontal, permission: "settings.manage" },
  { label: "Soporte", href: "/admin/support", icon: Headset, permission: "support.manage" },
  { label: "Seguridad", href: "/admin/security", icon: LockKeyhole },
  { label: "Verificar edad", href: "/admin/age-verification", icon: ShieldCheck, permission: "users.manage" },
  { label: "Juego responsable", href: "/admin/responsible-gaming", icon: Shield, permission: "responsible_gaming.manage" },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const [location] = useLocation();
  const [permissions, setPermissions] = useState<string[] | null>(null);

  useEffect(() => {
    let active = true;
    customFetch<{ permissions: string[] }>("/api/admin/access/permissions")
      .then(result => { if (active) setPermissions(result.permissions); })
      .catch(() => { if (active) setPermissions([]); });
    return () => { active = false; };
  }, []);

  const visibleNav = permissions === null
    ? NAV.filter(item => item.href === "/admin/security")
    : NAV.filter(item => !("permission" in item) || !item.permission || permissions.includes(item.permission));

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="flex">
        {/* Sidebar */}
        <aside className="hidden lg:flex w-52 flex-shrink-0 flex-col border-r border-border min-h-[calc(100vh-56px)] p-3 sticky top-14">
          <div className="flex items-center gap-2 mb-4 px-2">
            <Shield className="w-4 h-4 text-primary" />
            <span className="text-xs font-bold text-primary uppercase tracking-wider">Administracion</span>
          </div>
          <nav className="space-y-0.5">
            {visibleNav.map(item => {
              const Icon = item.icon;
              const isActive = location === item.href;
              return (
                <Link key={item.href} href={item.href}>
                  <span className={cn("flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm cursor-pointer transition-colors", isActive ? "bg-primary/10 text-primary font-semibold" : "text-muted-foreground hover:text-foreground hover:bg-muted/50")}>
                    <Icon className="w-4 h-4 flex-shrink-0" />
                    {item.label}
                  </span>
                </Link>
              );
            })}
          </nav>
        </aside>

        {/* Main content */}
        <main className="flex-1 p-4 lg:p-6 min-w-0">
          {/* Mobile nav */}
          <div className="lg:hidden overflow-x-auto pb-3 mb-4 flex gap-2">
            {visibleNav.map(item => (
              <Link key={item.href} href={item.href}>
                <span className={cn("flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap", location === item.href ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground")}>
                  {item.label}
                </span>
              </Link>
            ))}
          </div>
          {children}
        </main>
      </div>
      <BetSlip />
    </div>
  );
}
