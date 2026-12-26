import { useState } from "react";
import { Link } from "wouter";
import { useForgotPassword } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { CheckCircle } from "lucide-react";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const mutation = useForgotPassword();
  const { toast } = useToast();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await mutation.mutateAsync({ data: { email } });
      setSent(true);
    } catch {
      toast({ title: "Error", description: "No se pudo enviar el correo", variant: "destructive" });
    }
  };

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-8">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center">
          <Link href="/"><span className="text-2xl font-black text-primary cursor-pointer">BET<span className="text-foreground">PRO</span></span></Link>
        </div>

        {sent ? (
          <div className="text-center space-y-3">
            <CheckCircle className="w-12 h-12 text-primary mx-auto" />
            <h1 className="text-xl font-bold">Correo enviado</h1>
            <p className="text-muted-foreground text-sm">Si el correo existe, recibiras instrucciones para restablecer tu contrasena.</p>
            <Link href="/login"><Button variant="outline" className="w-full">Volver al inicio de sesion</Button></Link>
          </div>
        ) : (
          <>
            <div>
              <h1 className="text-2xl font-bold">Recuperar contrasena</h1>
              <p className="text-muted-foreground text-sm mt-1">Ingresa tu correo y te enviaremos instrucciones</p>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Correo electronico</Label>
                <Input id="email" type="email" placeholder="tu@email.com" value={email} onChange={e => setEmail(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full" disabled={mutation.isPending}>
                {mutation.isPending ? "Enviando..." : "Enviar instrucciones"}
              </Button>
            </form>
            <p className="text-center text-sm"><Link href="/login"><span className="text-primary hover:underline cursor-pointer">Volver al inicio de sesion</span></Link></p>
          </>
        )}
      </div>
    </div>
  );
}
