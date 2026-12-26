import { useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";

/** Aviso para cuentas con el correo sin verificar (hace falta para retirar fondos cuando el operador lo exige). */
export default function VerifyBanner() {
  const { toast } = useToast();
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const resend = async () => {
    setSending(true);
    try {
      const result = await customFetch<{ message: string }>("/api/auth/resend-verification", { method: "POST" });
      setSent(true);
      toast({ title: "Listo", description: result.message });
    } catch (err: any) {
      toast({ title: "No se pudo enviar", description: err?.data?.error ?? "Inténtalo más tarde", variant: "destructive" });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-yellow-400/10 border-b border-yellow-400/30 px-4 py-2 text-xs flex flex-wrap items-center justify-center gap-2" role="status">
      <span className="text-yellow-400">Confirma tu correo electrónico para poder retirar tus fondos.</span>
      <Button size="sm" variant="outline" className="h-7 text-xs" disabled={sending || sent} onClick={resend}>
        {sent ? "Enlace enviado" : sending ? "Enviando..." : "Reenviar enlace"}
      </Button>
    </div>
  );
}
