import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useLogin } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Eye, EyeOff } from "lucide-react";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const { login } = useAuth();
  const loginMutation = useLogin();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await loginMutation.mutateAsync({ data: { email, password } });
      if (res.twoFactorRequired && res.tempToken) {
        sessionStorage.setItem("betpro_2fa_temp_token", res.tempToken);
        navigate("/login/2fa");
        return;
      }
      if (!res.accessToken) throw new Error("No se recibió la sesión");
      login(res.accessToken, res.refreshToken);
      navigate("/");
    } catch (err: any) {
      toast({ title: "Error de inicio de sesión", description: err?.data?.error || "Credenciales inválidas", variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background flex">
      {/* Left panel - branding */}
      <div className="hidden lg:flex flex-1 bg-gradient-to-br from-primary/20 via-background to-background flex-col justify-between p-12">
        <div>
          <span className="text-3xl font-black tracking-tight text-primary">BET<span className="text-foreground">PRO</span></span>
          <p className="text-muted-foreground mt-2 text-sm">La plataforma de apuestas deportivas mas completa de Cuba</p>
        </div>
        <div className="space-y-6">
          {[
            { icon: "01", title: "Mejores cuotas", desc: "Cuotas competitivas en todos los deportes" },
            { icon: "02", title: "Pagos rapidos", desc: "Transfermovil, EnZona y Saldo Movil" },
            { icon: "03", title: "Seguro y confiable", desc: "Plataforma protegida y transparente" },
          ].map(item => (
            <div key={item.icon} className="flex items-start gap-4">
              <span className="text-3xl font-black text-primary/30">{item.icon}</span>
              <div>
                <p className="font-semibold text-sm">{item.title}</p>
                <p className="text-muted-foreground text-xs">{item.desc}</p>
              </div>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Apuesta con responsabilidad</p>
      </div>

      {/* Right panel - form */}
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="w-full max-w-sm space-y-6">
          <div>
            <h1 className="text-2xl font-black">Bienvenido de vuelta</h1>
            <p className="text-muted-foreground text-sm mt-1">Ingresa a tu cuenta para continuar</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Correo electronico</Label>
              <Input
                id="email"
                type="email"
                placeholder="tu@email.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Contrasena</Label>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  onClick={() => setShowPassword(!showPassword)}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div className="flex justify-end">
              <Link href="/forgot-password"><span className="text-xs text-primary hover:underline cursor-pointer">Olvide mi contrasena</span></Link>
            </div>
            <Button type="submit" className="w-full" disabled={loginMutation.isPending}>
              {loginMutation.isPending ? "Ingresando..." : "Iniciar sesion"}
            </Button>
          </form>

          <p className="text-center text-sm text-muted-foreground">
            No tienes cuenta?{" "}
            <Link href="/register"><span className="text-primary hover:underline cursor-pointer font-medium">Registrate aqui</span></Link>
          </p>
        </div>
      </div>
    </div>
  );
}
