import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useResetPassword } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { LockKeyhole } from "lucide-react";

export default function ResetPasswordPage() {
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const mutation = useResetPassword();
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get("token") || "");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      toast({ title: "Las contraseñas no coinciden", variant: "destructive" });
      return;
    }
    try {
      await mutation.mutateAsync({ data: { token: token.trim(), password } });
      toast({ title: "Contraseña actualizada", description: "Ya puedes iniciar sesión con tu nueva contraseña." });
      navigate("/login");
    } catch (error: any) {
      toast({ title: "No se pudo restablecer la contraseña", description: error?.data?.error || "El enlace puede haber expirado.", variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <Link href="/"><span className="text-2xl font-black text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span></Link>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center"><LockKeyhole className="w-5 h-5 text-primary" /></div>
          <div><h1 className="text-2xl font-bold">Nueva contraseña</h1><p className="text-muted-foreground text-sm mt-1">El enlace es válido durante una hora.</p></div>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2"><Label htmlFor="reset-token">Token del enlace</Label><Input id="reset-token" value={token} onChange={e => setToken(e.target.value)} placeholder="Pega aquí el token" required /></div>
          <div className="space-y-2"><Label htmlFor="new-password">Nueva contraseña</Label><Input id="new-password" type="password" autoComplete="new-password" minLength={6} value={password} onChange={e => setPassword(e.target.value)} required /></div>
          <div className="space-y-2"><Label htmlFor="confirm-password">Confirmar contraseña</Label><Input id="confirm-password" type="password" autoComplete="new-password" minLength={6} value={confirm} onChange={e => setConfirm(e.target.value)} required /></div>
          <Button type="submit" className="w-full" disabled={mutation.isPending}>{mutation.isPending ? "Guardando..." : "Guardar contraseña"}</Button>
        </form>
        <p className="text-center text-sm"><Link href="/login"><span className="text-primary hover:underline cursor-pointer">Volver al inicio de sesión</span></Link></p>
      </div>
    </div>
  );
}