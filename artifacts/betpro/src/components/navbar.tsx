import { Link, useLocation } from "wouter";
import { useAuth } from "@/lib/auth";
import { useBetSlip } from "@/lib/betslip";
import { useGetNotifications } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tv, Wallet, User, LogOut, Settings, Shield, ChevronDown, Ticket, Star, Headset } from "lucide-react";

export default function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const { selections, setIsOpen, isOpen } = useBetSlip();
  const [location] = useLocation();

  const { data: notifications } = useGetNotifications(
    { unreadOnly: true },
    { query: { queryKey: ["notifications", "unread"], enabled: isAuthenticated } as any }
  );
  const unreadCount = Array.isArray(notifications) ? notifications.length : 0;

  const sports = [
    { label: "Futbol", slug: "futbol" },
    { label: "Baloncesto", slug: "baloncesto" },
    { label: "Beisbol", slug: "beisbol" },
    { label: "Tenis", slug: "tenis" },
    { label: "Boxeo", slug: "boxeo" },
    { label: "MMA", slug: "mma" },
  ];

  return (
    <nav className="sticky top-0 z-50 bg-card border-b border-border">
      <div className="max-w-7xl mx-auto px-4">
        <div className="flex items-center justify-between h-14">
          {/* Logo */}
          <div className="flex items-center gap-6">
            <Link href="/">
              <span className="text-xl font-black tracking-tight text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span>
            </Link>
            {/* Sport nav */}
            <div className="hidden md:flex items-center gap-1">
              <Link href="/live">
                <span className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${location === "/live" ? "bg-destructive/20 text-destructive" : "text-muted-foreground hover:text-foreground"}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-destructive animate-pulse" />
                  EN VIVO
                </span>
              </Link>
              {sports.map(s => (
                <Link key={s.slug} href={`/sports/${s.slug}`}>
                  <span className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${location === `/sports/${s.slug}` ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                    {s.label}
                  </span>
                </Link>
              ))}
            </div>
          </div>

          {/* Right side */}
          <div className="flex items-center gap-2">
            {isAuthenticated && (
              <button
                onClick={() => setIsOpen(!isOpen)}
                className="relative flex items-center gap-2 px-3 py-1.5 rounded bg-secondary text-sm font-medium hover:bg-secondary/80 transition-colors"
              >
                <Ticket className="w-4 h-4 text-primary" />
                <span className="hidden sm:inline">Apuesta</span>
                {selections.length > 0 && (
                  <span className="absolute -top-1 -right-1 w-4 h-4 bg-primary text-primary-foreground text-[10px] font-bold rounded-full flex items-center justify-center">
                    {selections.length}
                  </span>
                )}
              </button>
            )}

            {isAuthenticated ? (
              <>
                <Link href="/wallet">
                  <Button variant="ghost" size="sm" className="gap-1.5 text-xs">
                    <Wallet className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline font-mono text-primary">${user?.balance?.toFixed(2) ?? "0.00"}</span>
                  </Button>
                </Link>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="sm" className="gap-1.5 text-xs">
                      <div className="w-6 h-6 rounded-full bg-primary flex items-center justify-center text-primary-foreground text-[10px] font-bold">
                        {user?.name?.[0]?.toUpperCase() ?? "U"}
                      </div>
                      <span className="hidden sm:inline max-w-[80px] truncate">{user?.name}</span>
                      <ChevronDown className="w-3 h-3 opacity-50" />
                      {unreadCount > 0 && <span className="absolute -top-1 -right-1 w-3.5 h-3.5 bg-destructive text-[9px] font-bold text-white rounded-full flex items-center justify-center">{unreadCount}</span>}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem asChild><Link href="/profile"><span className="flex items-center gap-2 w-full cursor-pointer"><User className="w-4 h-4" />Mi perfil</span></Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/bets"><span className="flex items-center gap-2 w-full cursor-pointer"><Ticket className="w-4 h-4" />Mis apuestas</span></Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/wallet"><span className="flex items-center gap-2 w-full cursor-pointer"><Wallet className="w-4 h-4" />Mi billetera</span></Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/favorites"><span className="flex items-center gap-2 w-full cursor-pointer"><Star className="w-4 h-4" />Mis favoritos</span></Link></DropdownMenuItem>
                    <DropdownMenuItem asChild><Link href="/support"><span className="flex items-center gap-2 w-full cursor-pointer"><Headset className="w-4 h-4" />Soporte</span></Link></DropdownMenuItem>
                    {isAdmin && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem asChild><Link href="/admin"><span className="flex items-center gap-2 w-full cursor-pointer"><Shield className="w-4 h-4 text-primary" />Panel Admin</span></Link></DropdownMenuItem>
                      </>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={logout} className="text-destructive cursor-pointer">
                      <LogOut className="w-4 h-4 mr-2" />Cerrar sesión
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link href="/login"><Button variant="ghost" size="sm">Iniciar sesión</Button></Link>
                <Link href="/register"><Button size="sm">Registrarse</Button></Link>
              </div>
            )}
          </div>
        </div>
      </div>
    </nav>
  );
}
