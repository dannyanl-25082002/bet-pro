import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useVerifyTwoFactor } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ShieldCheck } from "lucide-react";

export default function LoginTwoFactorPage() {
  const [, navigate] = useLocation();
  const { login } = useAuth();
  const { toast } = useToast();
  const verify = useVerifyTwoFactor();
  const [code, setCode] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const tempToken = sessionStorage.getItem("betpro_2fa_temp_token");
    const submittedCode = recoveryMode ? recoveryCode : code;
    if (!tempToken || !submittedCode) {
      toast({ title: "Sesión de verificación incompleta", description: "Vuelve a iniciar sesión.", variant: "destructive" });
      navigate("/login");
      return;
    }
    try {
      const response = await verify.mutateAsync({ data: { tempToken, code: submittedCode } });
      sessionStorage.removeItem("betpro_2fa_temp_token");
      if (!response.accessToken) throw new Error("No se recibió la sesión");
      login(response.accessToken);
      navigate("/");
    } catch (error: any) {
      toast({ title: "Código inválido", description: error?.data?.error || "Verifica el código e inténtalo de nuevo.", variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center"><Link href="/login"><span className="text-2xl font-black text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span></Link></div>
        <div className="text-center space-y-2"><div className="w-12 h-12 rounded-2xl bg-primary/10 flex items-center justify-center mx-auto"><ShieldCheck className="w-6 h-6 text-primary" /></div><h1 className="text-2xl font-black">Verificación de seguridad</h1><p className="text-sm text-muted-foreground">Introduce el código de tu aplicación autenticadora.</p></div>
        <form onSubmit={submit} className="space-y-5">
          {!recoveryMode ? (
            <div className="space-y-2">
              <Label htmlFor="auth-code">Código de autenticación</Label>
              <Input
                id="auth-code"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={event => setCode(event.target.value.replace(/\\D/g, "").slice(0, 6))}
                placeholder="000000"
                autoComplete="one-time-code"
                aria-describedby="auth-code-help"
                required
              />
              <p id="auth-code-help" className="text-xs text-muted-foreground">Introduce los seis dígitos de tu aplicación autenticadora.</p>
            </div>
          ) : (
            <div className="space-y-2"><Label htmlFor="recovery-code">Código de recuperación</Label><Input id="recovery-code" value={recoveryCode} onChange={e => setRecoveryCode(e.target.value.toUpperCase())} placeholder="XXXXXXXXXX" autoComplete="one-time-code" /></div>
          )}
          <Button type="submit" className="w-full" disabled={verify.isPending}>{verify.isPending ? "Verificando..." : "Continuar"}</Button>
        </form>
        <button type="button" className="w-full text-sm text-primary hover:underline" onClick={() => setRecoveryMode(value => !value)}>{recoveryMode ? "Usar código de autenticación" : "Usar código de recuperación"}</button>
        <p className="text-center text-sm"><Link href="/login"><span className="text-muted-foreground hover:text-foreground cursor-pointer">Cancelar</span></Link></p>
      </div>
    </div>
  );
}