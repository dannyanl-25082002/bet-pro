import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { useBetSlip } from "@/lib/betslip";
import {
  getGetNotificationsQueryKey,
  useGetNotifications,
  useMarkNotificationsRead,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  LayoutDashboard,
  Headset,
  LogOut,
  Shield,
  Star,
  Ticket,
  User,
  Wallet,
} from "lucide-react";

const notificationTypeLabels: Record<string, string> = {
  deposit: "Depósito",
  withdrawal: "Retiro",
  bet: "Apuesta",
  system: "Sistema",
};

function formatNotificationDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

export default function Navbar() {
  const { user, isAuthenticated, isAdmin, logout } = useAuth();
  const { selections, setIsOpen, isOpen } = useBetSlip();
  const [location] = useLocation();
  const queryClient = useQueryClient();

  const notificationsQueryKey = getGetNotificationsQueryKey();
  const { data: notifications = [], isLoading: notificationsLoading } = useGetNotifications(
    undefined,
    {
      query: {
        queryKey: notificationsQueryKey,
        enabled: isAuthenticated,
        refetchInterval: 30000,
        refetchOnWindowFocus: true,
      } as any,
    },
  );

  const markNotificationsRead = useMarkNotificationsRead({
    mutation: {
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: notificationsQueryKey });
      },
    },
  } as any);

  const unreadCount = notifications.filter((notification) => !notification.isRead).length;

  const markOneAsRead = (id: number) => {
    markNotificationsRead.mutate({ data: { ids: [id] } });
  };

  const markAllAsRead = () => {
    markNotificationsRead.mutate({ data: { all: true } });
  };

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
          <div className="flex items-center gap-6">
            <Link href="/">
              <span className="text-xl font-black tracking-tight text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span>
            </Link>
            <div className="hidden md:flex items-center gap-1">
              <Link href="/live">
                <span className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-semibold cursor-pointer transition-colors ${location === "/live" ? "bg-destructive/20 text-destructive" : "text-muted-foreground hover:text-foreground"}`}>
                  <span className="w-1.5 h-1.5 rounded-full bg-destructive animate-pulse" />
                  EN VIVO
                </span>
              </Link>
              {sports.map((sport) => (
                <Link key={sport.slug} href={`/sports/${sport.slug}`}>
                  <span className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer transition-colors ${location === `/sports/${sport.slug}` ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                    {sport.label}
                  </span>
                </Link>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2">
            {isAuthenticated && (
              <button
                type="button"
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
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="relative"
                      aria-label={unreadCount > 0 ? `Notificaciones: ${unreadCount} sin leer` : "Notificaciones"}
                    >
                      <Bell className="h-4 w-4" />
                      {unreadCount > 0 && (
                        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[9px] font-bold text-white">
                          {unreadCount > 99 ? "99+" : unreadCount}
                        </span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" sideOffset={8} className="w-[min(24rem,calc(100vw-1.5rem))] p-0">
                    <div className="flex items-center justify-between border-b px-4 py-3">
                      <div>
                        <h3 className="text-sm font-semibold">Notificaciones</h3>
                        <p className="text-xs text-muted-foreground">
                          {unreadCount === 0 ? "Estás al día" : `${unreadCount} sin leer`}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1.5 px-2 text-xs"
                        disabled={unreadCount === 0 || markNotificationsRead.isPending}
                        onClick={markAllAsRead}
                      >
                        <CheckCheck className="h-3.5 w-3.5" />
                        Leer todas
                      </Button>
                    </div>
                    <div className="max-h-[min(65vh,26rem)] overflow-y-auto">
                      {notificationsLoading ? (
                        <div className="px-4 py-8 text-center text-sm text-muted-foreground">
                          Cargando notificaciones...
                        </div>
                      ) : notifications.length === 0 ? (
                        <div className="flex flex-col items-center gap-2 px-4 py-9 text-center">
                          <Bell className="h-7 w-7 text-muted-foreground/50" />
                          <p className="text-sm font-medium">No tienes notificaciones</p>
                          <p className="text-xs text-muted-foreground">Aquí aparecerán los avisos de tu cuenta.</p>
                        </div>
                      ) : (
                        <div className="divide-y">
                          {notifications.map((notification) => (
                            <div
                              key={notification.id}
                              className={`flex items-start gap-3 px-4 py-3 transition-colors ${notification.isRead ? "bg-background" : "bg-primary/5"}`}
                            >
                              <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${notification.isRead ? "bg-muted-foreground/30" : "bg-primary"}`} />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="truncate text-sm font-semibold">{notification.title}</p>
                                  <span className="shrink-0 text-[10px] text-muted-foreground">
                                    {formatNotificationDate(notification.createdAt)}
                                  </span>
                                </div>
                                <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">
                                  {notification.message}
                                </p>
                                <div className="mt-2 flex items-center justify-between gap-2">
                                  <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
                                    {notificationTypeLabels[notification.type] ?? "Aviso"}
                                  </span>
                                  {!notification.isRead && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="h-7 gap-1 px-2 text-xs"
                                      disabled={markNotificationsRead.isPending}
                                      onClick={() => markOneAsRead(notification.id)}
                                    >
                                      <Check className="h-3 w-3" />
                                      Marcar leída
                                    </Button>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>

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
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-48">
                    <DropdownMenuItem asChild><Link href="/dashboard"><span className="flex items-center gap-2 w-full cursor-pointer"><LayoutDashboard className="w-4 h-4"/>Panel de usuario</span></Link></DropdownMenuItem>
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
