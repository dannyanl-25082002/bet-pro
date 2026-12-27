import { useState } from "react";
import AdminLayout from "./layout";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useGetTwoFactorStatus, useSetupTwoFactor, useVerifyTwoFactorSetup, useDisableTwoFactor, getGetTwoFactorStatusQueryKey } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { ShieldCheck, Copy, KeyRound } from "lucide-react";

export default function AdminSecurityPage() {
  const { data: status, isLoading } = useGetTwoFactorStatus();
  const { logout } = useAuth();
  const setup = useSetupTwoFactor();
  const verifySetup = useVerifyTwoFactorSetup();
  const disable = useDisableTwoFactor();
  const client = useQueryClient();
  const { toast } = useToast();
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [reauthenticate, setReauthenticate] = useState(false);

  const startSetup = async () => {
    try { setSetupData(await setup.mutateAsync()); setRecoveryCodes([]); } catch (error: any) { toast({ title: "No se pudo iniciar la configuración", description: error?.data?.error, variant: "destructive" }); }
  };
  const confirmSetup = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const result = await verifySetup.mutateAsync({ data: { code } }) as { recoveryCodes: string[]; reauthenticate?: boolean };
      setRecoveryCodes(result.recoveryCodes);
      setSetupData(null);
      setCode("");
      setReauthenticate(Boolean(result.reauthenticate));
      if (!result.reauthenticate) await client.invalidateQueries({ queryKey: getGetTwoFactorStatusQueryKey() });
      toast({
        title: "Doble verificación activada",
        description: result.reauthenticate
          ? "Guarda tus códigos. Por seguridad, las sesiones anteriores se cerraron y tendrás que iniciar sesión de nuevo."
          : "Guarda tus códigos de recuperación en un lugar seguro.",
      });
    } catch (error: any) { toast({ title: "Código inválido", description: error?.data?.error, variant: "destructive" }); }
  };
  const disableTwoFactor = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await disable.mutateAsync({ data: { password, code } });
      setPassword(""); setCode("");
      await client.invalidateQueries({ queryKey: getGetTwoFactorStatusQueryKey() });
      toast({ title: "Doble verificación desactivada" });
    } catch (error: any) { toast({ title: "No se pudo desactivar", description: error?.data?.error, variant: "destructive" }); }
  };
  const copy = async (value: string) => { await navigator.clipboard?.writeText(value); toast({ title: "Copiado" }); };

  return <AdminLayout><div className="max-w-2xl space-y-6"><div className="flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-primary" /><div><h1 className="text-2xl font-black">Seguridad del administrador</h1><p className="text-sm text-muted-foreground">Protege el acceso al panel con una aplicación autenticadora.</p></div></div>
    <div className="rounded-xl border border-border bg-card p-6 space-y-5">
      <div className="flex items-center justify-between"><div><p className="font-semibold">Doble verificación TOTP</p><p className="text-xs text-muted-foreground mt-1">Se solicitará un código adicional en cada inicio de sesión administrativo.</p></div><span className={`text-xs font-bold px-2 py-1 rounded-full ${status?.enabled ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}`}>{isLoading ? "Cargando..." : status?.enabled ? "Activa" : "Inactiva"}</span></div>
      {!status?.enabled && !setupData && !reauthenticate && <Button onClick={startSetup} disabled={setup.isPending} className="gap-2"><KeyRound className="w-4 h-4" />{setup.isPending ? "Generando..." : "Configurar autenticador"}</Button>}
      {setupData && <div className="space-y-4 border-t border-border pt-5"><div><Label>Clave secreta</Label><div className="flex gap-2 mt-1"><Input readOnly value={setupData.secret} /><Button type="button" variant="outline" size="icon" onClick={() => copy(setupData.secret)}><Copy className="w-4 h-4" /></Button></div><p className="text-xs text-muted-foreground mt-1">Añade esta clave manualmente en Google Authenticator, Authy u otra aplicación TOTP.</p></div><div><Label>URI de configuración</Label><Input readOnly value={setupData.otpauthUrl} className="mt-1 text-xs" /></div><form onSubmit={confirmSetup} className="space-y-3"><Label>Código de 6 dígitos</Label><Input inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ""))} placeholder="000000" required /><Button type="submit" disabled={verifySetup.isPending}>{verifySetup.isPending ? "Verificando..." : "Activar doble verificación"}</Button></form></div>}
      {recoveryCodes.length > 0 && <div className="border-t border-border pt-5 space-y-3"><p className="font-semibold text-sm">Códigos de recuperación</p><p className="text-xs text-muted-foreground">Se muestran una sola vez. Guarda una copia; cada código puede utilizarse una sola vez.</p><div className="grid grid-cols-2 gap-2">{recoveryCodes.map(item => <button type="button" key={item} onClick={() => copy(item)} className="font-mono text-sm text-left rounded border border-border px-3 py-2 hover:bg-muted">{item}</button>)}</div>{reauthenticate && <Button type="button" onClick={() => { logout(); window.location.assign("/login"); }}>He guardado mis códigos — volver a iniciar sesión</Button>}</div>}
      {status?.enabled && !setupData && !reauthenticate && <form onSubmit={disableTwoFactor} className="border-t border-border pt-5 space-y-3"><p className="font-semibold text-sm">Desactivar protección</p><div className="space-y-1"><Label>Contraseña actual</Label><Input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></div><div className="space-y-1"><Label>Código TOTP o de recuperación</Label><Input value={code} onChange={e => setCode(e.target.value.toUpperCase())} required /></div><Button type="submit" variant="outline" disabled={disable.isPending}>{disable.isPending ? "Desactivando..." : "Desactivar doble verificación"}</Button></form>}
    </div>
  </div></AdminLayout>;
}