import { useState } from "react";
import { Link, useLocation } from "wouter";
import { useRegister } from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { MIN_AGE } from "@/lib/legal";
import { useToast } from "@/hooks/use-toast";

export default function RegisterPage() {
  const [form, setForm] = useState({ name: "", username: "", email: "", phone: "", password: "", confirmPassword: "" });
  const [acceptTerms, setAcceptTerms] = useState(false);
  const { login } = useAuth();
  const registerMutation = useRegister();
  const [, navigate] = useLocation();
  const { toast } = useToast();

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.password !== form.confirmPassword) {
      toast({ title: "Error", description: "Las contrasenhas no coinciden", variant: "destructive" });
      return;
    }
    if (!acceptTerms) {
      toast({ title: "Falta un paso", description: `Debes confirmar que tienes ${MIN_AGE} años o más y aceptar los términos`, variant: "destructive" });
      return;
    }
    try {
      const res = await registerMutation.mutateAsync({ data: { name: form.name, username: form.username, email: form.email, phone: form.phone, password: form.password, acceptTerms } as any });
      login(res.accessToken!, res.refreshToken);
      navigate("/");
    } catch (err: any) {
      toast({ title: "Error de registro", description: err?.data?.error || "No se pudo crear la cuenta", variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-8">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <Link href="/"><span className="text-3xl font-black tracking-tight text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span></Link>
          <h1 className="text-xl font-bold mt-4">Crea tu cuenta</h1>
          <p className="text-muted-foreground text-sm mt-1">Unete y empieza a apostar hoy</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="name">Nombre completo</Label>
              <Input id="name" placeholder="Juan Garcia" value={form.name} onChange={set("name")} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="username">Usuario</Label>
              <Input id="username" placeholder="juangarcia" value={form.username} onChange={set("username")} required />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="email">Correo electronico</Label>
            <Input id="email" type="email" placeholder="tu@email.com" value={form.email} onChange={set("email")} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="phone">Telefono</Label>
            <Input id="phone" placeholder="5300000000" value={form.phone} onChange={set("phone")} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="password">Contrasena</Label>
            <Input id="password" type="password" placeholder="••••••••" value={form.password} onChange={set("password")} required minLength={8} />
            <p className="text-xs text-muted-foreground">Mínimo 8 caracteres, con letras y números.</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="confirm">Confirmar contrasena</Label>
            <Input id="confirm" type="password" placeholder="••••••••" value={form.confirmPassword} onChange={set("confirmPassword")} required />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox id="accept-terms" checked={acceptTerms} onCheckedChange={(value) => setAcceptTerms(value === true)} className="mt-0.5" />
            <Label htmlFor="accept-terms" className="text-xs font-normal leading-relaxed text-muted-foreground">
              Tengo {MIN_AGE} años o más y acepto los{" "}
              <Link href="/terms"><span className="text-primary hover:underline cursor-pointer">Términos y condiciones</span></Link> y la{" "}
              <Link href="/privacy"><span className="text-primary hover:underline cursor-pointer">Política de privacidad</span></Link>.
            </Label>
          </div>
          <Button type="submit" className="w-full" disabled={registerMutation.isPending || !acceptTerms}>
            {registerMutation.isPending ? "Creando cuenta..." : "Crear cuenta"}
          </Button>
        </form>

        <p className="text-center text-sm text-muted-foreground">
          Ya tienes cuenta?{" "}
          <Link href="/login"><span className="text-primary hover:underline cursor-pointer font-medium">Iniciar sesion</span></Link>
        </p>
      </div>
    </div>
  );
}
