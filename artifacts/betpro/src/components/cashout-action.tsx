import { useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { Wallet } from "lucide-react";

export default function CashoutAction({ betId, onDone }: { betId: number; onDone: () => void }) {
  const [quote, setQuote] = useState<{ quoteId: number; amount: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const { toast } = useToast();

  const requestQuote = async () => {
    setBusy(true);
    try {
      const result = await customFetch<{ quoteId: number; amount: number }>(`/api/bets/${betId}/cashout/quote`, { method: "POST" });
      setQuote(result);
      setIdempotencyKey(crypto.randomUUID());
    } catch (error: any) {
      toast({ title: "Cash Out no disponible", description: error?.data?.error || "No se pudo calcular una oferta.", variant: "destructive" });
    } finally { setBusy(false); }
  };

  const accept = async () => {
    if (!quote) return;
    setBusy(true);
    try {
      await customFetch(`/api/bets/${betId}/cashout`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey ?? crypto.randomUUID() },
        body: JSON.stringify({ quoteId: quote.quoteId }),
      });
      toast({ title: "Cash Out realizado", description: `Se acreditaron $${quote.amount.toFixed(2)} en tu saldo.` });
      setQuote(null);
      setIdempotencyKey(null);
      onDone();
    } catch (error: any) {
      toast({ title: "Cash Out rechazado", description: error?.data?.error || "La oferta expiró o la apuesta cambió.", variant: "destructive" });
      if (error?.status === 409) { setQuote(null); setIdempotencyKey(null); }
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-3 border-t border-border pt-3 flex flex-wrap items-center justify-between gap-2">
      {quote ? (
        <>
          <span className="text-sm">Oferta: <strong className="text-primary">${quote.amount.toFixed(2)}</strong> <span className="text-xs text-muted-foreground">(válida 15 s)</span></span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={requestQuote} disabled={busy}>Actualizar</Button>
            <Button size="sm" onClick={accept} disabled={busy}>Aceptar Cash Out</Button>
          </div>
        </>
      ) : <Button size="sm" variant="outline" onClick={requestQuote} disabled={busy}><Wallet className="w-4 h-4 mr-2" />{busy ? "Calculando..." : "Calcular Cash Out"}</Button>}
    </div>
  );
}
