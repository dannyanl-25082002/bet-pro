import { useState, useEffect } from "react";
import Layout from "@/components/layout";
import { useAuth } from "@/lib/auth";
import { useUpdateMe, useChangePassword, useGetResponsibleSettings, useUpdateResponsibleSettings, getGetResponsibleSettingsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMeQueryKey, customFetch } from "@workspace/api-client-react";
import { User, Lock, ShieldCheck, MonitorSmartphone, RefreshCw, LogOut } from "lucide-react";

export default function ProfilePage() {
  const { user, login } = useAuth();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const updateMe = useUpdateMe();
  const changePassword = useChangePassword();
  const { data: responsible } = useGetResponsibleSettings();
  const updateResponsible = useUpdateResponsibleSettings();

  const [profile, setProfile] = useState({ name: "", phone: "" });
  const [passwords, setPasswords] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [limits, setLimits] = useState({ daily: "", weekly: "", monthly: "", selfExcludedUntil: "" });
  const [sessions, setSessions] = useState<Array<{ id: string; userAgent: string | null; createdAt: string; lastUsedAt: string; expiresAt: string; current: boolean }>>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionAction, setSessionAction] = useState<string | null>(null);

  const loadSessions = async () => {
    setSessionsLoading(true);
    try {
      const result = await customFetch<{ sessions: typeof sessions }>("/api/auth/sessions");
      setSessions(result.sessions ?? []);
    } catch (err: any) {
      toast({ title: "No se pudieron cargar las sesiones", description: err?.data?.error || "Inténtalo de nuevo.", variant: "destructive" });
    } finally {
      setSessionsLoading(false);
    }
  };

  useEffect(() => { void loadSessions(); }, []);

  const revokeDeviceSession = async (sessionId: string, current: boolean) => {
    setSessionAction(sessionId);
    try {
      await customFetch(`/api/auth/sessions/${sessionId}`, { method: "DELETE" });
      if (current) {
        toast({ title: "Sesión cerrada", description: "Vuelve a iniciar sesión para continuar." });
        window.location.assign("/login");
        return;
      }
      await loadSessions();
      toast({ title: "Sesión revocada", description: "El dispositivo ya no podrá acceder a tu cuenta." });
    } catch (err: any) {
      toast({ title: "No se pudo revocar la sesión", description: err?.data?.error || "Inténtalo de nuevo.", variant: "destructive" });
    } finally {
      setSessionAction(null);
    }
  };

  const revokeEverySession = async () => {
    setSessionAction("all");
    try {
      await customFetch("/api/auth/sessions", { method: "DELETE" });
      window.location.assign("/login");
    } catch (err: any) {
      toast({ title: "No se pudieron cerrar las sesiones", description: err?.data?.error || "Inténtalo de nuevo.", variant: "destructive" });
      setSessionAction(null);
    }
  };

  useEffect(() => {
    if (user) setProfile({ name: user.name ?? "", phone: user.phone ?? "" });
  }, [user]);

  useEffect(() => {
    if (responsible) {
      setLimits({
        daily: responsible.dailyBetLimit == null ? "" : String(responsible.dailyBetLimit),
        weekly: responsible.weeklyBetLimit == null ? "" : String(responsible.weeklyBetLimit),
        monthly: responsible.monthlyBetLimit == null ? "" : String(responsible.monthlyBetLimit),
        selfExcludedUntil: responsible.selfExcludedUntil ? responsible.selfExcludedUntil.slice(0, 10) : "",
      });
    }
  }, [responsible]);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateMe.mutateAsync({ data: profile });
      queryClient.invalidateQueries({ queryKey: getGetMeQueryKey() });
      toast({ title: "Perfil actualizado", description: "Tus datos han sido guardados" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error || "No se pudo actualizar el perfil", variant: "destructive" });
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwords.newPassword !== passwords.confirmPassword) {
      toast({ title: "Error", description: "Las contrasenhas no coinciden", variant: "destructive" });
      return;
    }
    try {
      const result = await changePassword.mutateAsync({ data: { currentPassword: passwords.currentPassword, newPassword: passwords.newPassword } }) as { accessToken?: string };
      // El servidor cierra las otras sesiones y entrega tokens nuevos para esta.
      if (result?.accessToken) login(result.accessToken);
      setPasswords({ currentPassword: "", newPassword: "", confirmPassword: "" });
      await loadSessions();
      toast({ title: "Contrasena actualizada", description: "Tu contrasena ha sido cambiada exitosamente" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error || "No se pudo cambiar la contrasena", variant: "destructive" });
    }
  };

  const handleResponsibleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateResponsible.mutateAsync({
        data: {
          dailyBetLimit: limits.daily ? Number(limits.daily) : null,
          weeklyBetLimit: limits.weekly ? Number(limits.weekly) : null,
          monthlyBetLimit: limits.monthly ? Number(limits.monthly) : null,
          selfExcludedUntil: limits.selfExcludedUntil || null,
        },
      });
      queryClient.invalidateQueries({ queryKey: getGetResponsibleSettingsQueryKey() });
      toast({ title: "Controles actualizados", description: "Tus límites de juego responsable fueron guardados." });
    } catch (err: any) {
      toast({ title: "No se pudieron guardar los controles", description: err?.data?.error || "Revisa los valores.", variant: "destructive" });
    }
  };

  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
        <h1 className="text-2xl font-black">Mi Perfil</h1>

        {/* Profile info */}
        <div className="bg-card border border-border rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <User className="w-4 h-4 text-primary" />
            <h2 className="font-semibold">Informacion personal</h2>
          </div>
          <div className="flex items-center gap-4 pb-4 border-b border-border">
            <div className="w-14 h-14 rounded-full bg-primary/20 flex items-center justify-center text-2xl font-black text-primary">
              {user?.name?.[0]?.toUpperCase()}
            </div>
            <div>
              <p className="font-bold">{user?.name}</p>
              <p className="text-sm text-muted-foreground">@{user?.username}</p>
              <p className="text-xs text-muted-foreground">{user?.email}</p>
            </div>
          </div>
          <form onSubmit={handleProfileSave} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="name">Nombre completo</Label>
              <Input id="name" value={profile.name} onChange={e => setProfile(p => ({ ...p, name: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="phone">Telefono</Label>
              <Input id="phone" value={profile.phone} onChange={e => setProfile(p => ({ ...p, phone: e.target.value }))} />
            </div>
            <div className="space-y-1">
              <Label>Correo electronico</Label>
              <Input value={user?.email ?? ""} disabled className="opacity-50" />
            </div>
            <Button type="submit" disabled={updateMe.isPending}>
              {updateMe.isPending ? "Guardando..." : "Guardar cambios"}
            </Button>
          </form>
        </div>

        {/* Change password */}
        <div className="bg-card border border-border rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 mb-2">
            <Lock className="w-4 h-4 text-primary" />
            <h2 className="font-semibold">Cambiar contrasena</h2>
          </div>
          <form onSubmit={handlePasswordChange} className="space-y-3">
            <div className="space-y-1">
              <Label>Contrasena actual</Label>
              <Input type="password" value={passwords.currentPassword} onChange={e => setPasswords(p => ({ ...p, currentPassword: e.target.value }))} required />
            </div>
            <div className="space-y-1">
              <Label>Nueva contrasena</Label>
              <Input type="password" value={passwords.newPassword} onChange={e => setPasswords(p => ({ ...p, newPassword: e.target.value }))} required minLength={6} />
            </div>
            <div className="space-y-1">
              <Label>Confirmar nueva contrasena</Label>
              <Input type="password" value={passwords.confirmPassword} onChange={e => setPasswords(p => ({ ...p, confirmPassword: e.target.value }))} required />
            </div>
            <Button type="submit" variant="outline" disabled={changePassword.isPending}>
              {changePassword.isPending ? "Cambiando..." : "Cambiar contrasena"}
            </Button>
          </form>
        </div>

        <div className="bg-card border border-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <MonitorSmartphone className="w-4 h-4 text-primary" />
              <div>
                <h2 className="font-semibold">Sesiones y dispositivos</h2>
                <p className="text-xs text-muted-foreground mt-1">Consulta dónde está abierta tu cuenta y revoca accesos que no reconozcas.</p>
              </div>
            </div>
            <Button type="button" variant="ghost" size="icon" onClick={() => void loadSessions()} disabled={sessionsLoading}>
              <RefreshCw className={`w-4 h-4 ${sessionsLoading ? "animate-spin" : ""}`} />
            </Button>
          </div>
          {sessionsLoading && sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Cargando sesiones...</p>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay sesiones activas registradas.</p>
          ) : (
            <div className="space-y-3">
              {sessions.map(session => (
                <div key={session.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border p-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-medium break-all">{session.userAgent || "Navegador o dispositivo desconocido"}</p>
                      {session.current && <span className="text-xs rounded-full bg-primary/10 text-primary px-2 py-0.5">Este dispositivo</span>}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">Último uso: {new Date(session.lastUsedAt).toLocaleString()}</p>
                    <p className="text-xs text-muted-foreground">Creada: {new Date(session.createdAt).toLocaleString()} · Expira: {new Date(session.expiresAt).toLocaleString()}</p>
                  </div>
                  <Button type="button" variant="outline" size="sm" disabled={!!sessionAction} onClick={() => void revokeDeviceSession(session.id, session.current)}>
                    <LogOut className="w-4 h-4 mr-2" /> {session.current ? "Cerrar esta sesión" : "Revocar"}
                  </Button>
                </div>
              ))}
            </div>
          )}
          <div className="pt-2 border-t border-border">
            <Button type="button" variant="destructive" size="sm" disabled={!!sessionAction || sessions.length === 0} onClick={() => void revokeEverySession()}>
              {sessionAction === "all" ? "Cerrando..." : "Cerrar todas las sesiones"}
            </Button>
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2 mb-1">
            <ShieldCheck className="w-4 h-4 text-primary" />
            <div>
              <h2 className="font-semibold">Juego responsable</h2>
              <p className="text-xs text-muted-foreground mt-1">Define límites para mantener el control de tu actividad.</p>
            </div>
          </div>
          <form onSubmit={handleResponsibleSave} className="space-y-4">
            <div className="grid sm:grid-cols-3 gap-3">
              <div className="space-y-1"><Label>Límite diario</Label><Input type="number" min="1" step="0.01" placeholder="Sin límite" value={limits.daily} onChange={e => setLimits(p => ({ ...p, daily: e.target.value }))} /></div>
              <div className="space-y-1"><Label>Límite semanal</Label><Input type="number" min="1" step="0.01" placeholder="Sin límite" value={limits.weekly} onChange={e => setLimits(p => ({ ...p, weekly: e.target.value }))} /></div>
              <div className="space-y-1"><Label>Límite mensual</Label><Input type="number" min="1" step="0.01" placeholder="Sin límite" value={limits.monthly} onChange={e => setLimits(p => ({ ...p, monthly: e.target.value }))} /></div>
            </div>
            <div className="space-y-1">
              <Label>Autoexclusión temporal</Label>
              <Input type="date" min={new Date().toISOString().slice(0, 10)} value={limits.selfExcludedUntil} onChange={e => setLimits(p => ({ ...p, selfExcludedUntil: e.target.value }))} />
              <p className="text-xs text-muted-foreground">Durante este período no podrás realizar apuestas. Deja el campo vacío para quitar una autoexclusión futura.</p>
            </div>
            <Button type="submit" variant="outline" disabled={updateResponsible.isPending}>{updateResponsible.isPending ? "Guardando..." : "Guardar controles"}</Button>
          </form>
        </div>
      </div>
    </Layout>
  );
}
