import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { customFetch } from "@workspace/api-client-react";
import Navbar from "@/components/navbar";
import BetSlip from "@/components/betslip";
import { Users, UserCog, TrendingUp, ArrowDownLeft, ArrowUpRight, Activity, BarChart2, Settings, FileText, Shield, Home, Headset, SlidersHorizontal, LockKeyhole, ClipboardCheck, ShieldCheck, Gift, KeyRound, Download } from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { label: "Dashboard", href: "/admin", icon: Home, permission: "dashboard.view" },
  { label: "Usuarios", href: "/admin/users", icon: Users, permission: "users.read" },
  { label: "Administradores", href: "/admin/staff", icon: UserCog, permission: "admins.manage" },
  { label: "Eventos", href: "/admin/events", icon: Activity, permission: "events.manage" },
  { label: "Importar partidos", href: "/admin/import-events", icon: Download, permission: "events.manage" },
  { label: "Deportes y feed", href: "/admin/sports", icon: Activity, permission: "events.manage" },
  { label: "Credenciales API", href: "/admin/provider-secrets", icon: KeyRound, superAdminOnly: true },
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
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [permissionError, setPermissionError] = useState<"unauthorized" | "forbidden" | "network" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setPermissions(null);
    setPermissionError(null);
    customFetch<{ permissions: string[] }>("/api/admin/access/permissions")
      .then(result => {
        if (!Array.isArray(result.permissions)) throw new Error("INVALID_PERMISSIONS_RESPONSE");
        if (active) setPermissions(result.permissions);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const failure = error as { status?: number; response?: { status?: number }; statusCode?: number };
        const status = failure?.status ?? failure?.statusCode ?? failure?.response?.status;
        setPermissionError(status === 401 ? "unauthorized" : status === 403 ? "forbidden" : "network");
      });
    return () => { active = false; };
  }, [reloadKey]);

  useEffect(() => {
    let active = true;
    setIsSuperAdmin(false);
    customFetch<{ allowed: boolean }>("/api/providers/admin/access")
      .then(result => { if (active) setIsSuperAdmin(result.allowed === true); })
      .catch(() => { if (active) setIsSuperAdmin(false); });
    return () => { active = false; };
  }, [reloadKey]);

  const visibleNav = permissions === null
    ? NAV.filter(item => item.href === "/admin/security")
    : NAV.filter(item => {
      if ("superAdminOnly" in item && item.superAdminOnly && !isSuperAdmin) return false;
      return !("permission" in item) || !item.permission || permissions.includes(item.permission);
    });

  return (
    <div className="min-h-screen bg-background">
      <Navbar />
      <div className="flex">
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

        <main className="flex-1 p-4 lg:p-6 min-w-0">
          <div className="lg:hidden overflow-x-auto pb-3 mb-4 flex gap-2">
            {visibleNav.map(item => (
              <Link key={item.href} href={item.href}>
                <span className={cn("flex-shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors whitespace-nowrap", location === item.href ? "bg-primary text-primary-foreground" : "bg-card border border-border text-muted-foreground")}>
                  {item.label}
                </span>
              </Link>
            ))}
          </div>
          {permissions === null && !permissionError && (
            <div className="mb-4 rounded-lg border border-border bg-card p-3 text-sm text-muted-foreground" role="status">
              Cargando permisos administrativos…
            </div>
          )}
          {permissionError && (
            <div className="mb-4 rounded-lg border border-destructive/40 bg-destructive/5 p-4" role="alert">
              <p className="font-semibold text-sm">
                {permissionError === "unauthorized" ? "La sesión administrativa ha caducado." :
                  permissionError === "forbidden" ? "Esta cuenta no tiene acceso al panel administrativo." :
                    "No se pudieron cargar los permisos administrativos."}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {permissionError === "unauthorized" ? "Inicia sesión de nuevo y completa la verificación de dos factores si se solicita." :
                  permissionError === "forbidden" ? "Comprueba que la cuenta tenga un rol administrativo activo." :
                    "El panel no ocultará silenciosamente sus secciones. Comprueba la conexión y vuelve a intentarlo."}
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button type="button" onClick={() => setReloadKey(value => value + 1)} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">Reintentar</button>
                {permissionError === "unauthorized" && (
                  <Link href="/login"><span className="cursor-pointer rounded-md border border-border px-3 py-2 text-sm">Ir al inicio de sesión</span></Link>
                )}
              </div>
            </div>
          )}
          {permissions !== null && permissions.length === 0 && (
            <div className="mb-4 rounded-lg border border-border p-3 text-sm text-muted-foreground" role="status">
              La cuenta está autenticada, pero no tiene permisos administrativos asignados.
            </div>
          )}
          {children}
        </main>
      </div>
      <BetSlip />
    </div>
  );
}
