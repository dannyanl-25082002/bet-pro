import { payoutFor } from "@/lib/odds";
import { useState } from "react";
import { useBetSlip } from "@/lib/betslip";
import { useAuth } from "@/lib/auth";
import { placeBet as submitBet } from "@workspace/api-client-react";
import { fingerprintFinancialRequest, getFinancialRequestKey, clearFinancialRequestKey } from "@/lib/financial-request-idempotency";
import { useQueryClient } from "@tanstack/react-query";
import { getGetWalletQueryKey, getGetBetsQueryKey } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Trash2, ChevronDown, ChevronUp, TrendingUp } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useLocation } from "wouter";

export default function BetSlip() {
  const { selections, removeSelection, updateOdds, clearSlip, isOpen, setIsOpen, totalOdds, combinationMode, setCombinationMode } = useBetSlip();
  const { isAuthenticated } = useAuth();
  const [stake, setStake] = useState("");
  const [promotionCode, setPromotionCode] = useState("");
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen || selections.length === 0) {
    if (!isOpen) return null;
    return (
      <div className="fixed bottom-4 right-4 z-50 bg-card border border-border rounded-xl shadow-2xl p-4 w-72">
        <div className="flex items-center justify-between mb-2">
          <span className="text-sm font-semibold">Boleto de Apuesta</span>
          <button onClick={() => setIsOpen(false)}><X className="w-4 h-4" /></button>
        </div>
        <p className="text-muted-foreground text-sm text-center py-4">Sin selecciones. Haz clic en una cuota para añadirla.</p>
      </div>
    );
  }

  const stakeNum = parseFloat(stake) || 0;
  const potentialWin = payoutFor(stakeNum, totalOdds || 1);

  const handlePlaceBet = async () => {
    if (!isAuthenticated) {
      navigate("/login");
      return;
    }
    if (stakeNum <= 0) {
      toast({ title: "Monto requerido", description: "Ingresa un monto para apostar", variant: "destructive" });
      return;
    }
    if (combinationMode === "same_event" && (selections.length < 2 || new Set(selections.map(item => item.eventId)).size !== 1)) {
      toast({ title: "Combinada del partido inválida", description: "Selecciona al menos dos mercados compatibles del mismo partido.", variant: "destructive" });
      return;
    }
    const payload = {
      type: selections.length === 1 ? "single" as const : "combined" as const,
      combinationMode: selections.length > 1 ? combinationMode : "standard",
      amount: stakeNum,
      ...(promotionCode.trim() ? { promotionCode: promotionCode.trim().toUpperCase() } : {}),
      selections: selections.map(s => ({
        oddsId: s.oddsId,
        eventId: s.eventId,
        marketId: s.marketId,
        oddsValue: s.oddsValue,
      })),
    };
    setIsSubmitting(true);
    let fingerprint: string | undefined;
    try {
      fingerprint = await fingerprintFinancialRequest(payload);
      const idempotencyKey = getFinancialRequestKey("bet", fingerprint);
      await submitBet(payload as any, { headers: { "Idempotency-Key": idempotencyKey } });
      clearFinancialRequestKey("bet", fingerprint);
      queryClient.invalidateQueries({ queryKey: getGetWalletQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetBetsQueryKey() });
      clearSlip();
      setIsOpen(false);
      setStake("");
      setPromotionCode("");
      toast({ title: "Apuesta realizada", description: `Ganancia potencial: $${potentialWin.toFixed(2)}` });
    } catch (err: any) {
      if (err?.status === 409 && err?.data?.code === "ODDS_CHANGED" && Array.isArray(err.data.changes)) {
        updateOdds(err.data.changes);
        toast({ title: "Las cuotas cambiaron", description: "Revisamos tu cupón con las cuotas actuales. Confirma de nuevo si sigues de acuerdo.", variant: "destructive" });
        return;
      }
      toast({ title: "Error", description: err?.data?.error || "No se pudo realizar la apuesta", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed bottom-4 right-4 z-50 bg-card border border-border rounded-xl shadow-2xl w-80">
      <div className="flex items-center justify-between p-3 border-b border-border">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-primary" />
          <span className="text-sm font-semibold">Boleto ({selections.length})</span>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={clearSlip} title="Limpiar"><Trash2 className="w-4 h-4 text-muted-foreground hover:text-destructive" /></button>
          <button onClick={() => setIsOpen(false)}><X className="w-4 h-4 text-muted-foreground hover:text-foreground" /></button>
        </div>
      </div>
      <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2 text-xs">\n        <span className="text-muted-foreground">Tipo de combinada</span>\n        <div className="flex rounded-lg border border-border p-0.5 gap-0.5">\n          <button type="button" onClick={() => setCombinationMode("standard")} className={`px-2 py-1 rounded-md ${combinationMode === "standard" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Normal</button>\n          <button type="button" onClick={() => setCombinationMode("same_event")} className={`px-2 py-1 rounded-md ${combinationMode === "same_event" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}>Mismo partido</button>\n        </div>\n      </div>\n      {combinationMode === "same_event" && <p className="px-3 pt-2 text-[11px] text-muted-foreground">Solo permite selecciones compatibles del mismo partido.</p>}\n      <div className="max-h-64 overflow-y-auto">
        {selections.map((sel: any) => (
          <div key={sel.oddsId} className="p-3 border-b border-border/50 flex items-start gap-2">
            <div className="flex-1 min-w-0">
              <p className="text-xs text-muted-foreground truncate">{sel.eventName}</p>
              <p className="text-xs font-medium truncate">{sel.marketName}</p>
              <p className="text-xs text-primary font-semibold">{sel.oddsLabel}</p>
            </div>
            <div className="text-right flex-shrink-0">
              <p className="text-sm font-bold text-primary">{Number(sel.oddsValue).toFixed(2)}</p>
              <button onClick={() => removeSelection(sel.oddsId)}><X className="w-3 h-3 text-muted-foreground hover:text-destructive mt-0.5" /></button>
            </div>
          </div>
        ))}
      </div>
      <div className="p-3 space-y-3">
        {selections.length > 1 && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Cuota total</span>
            <span className="font-bold text-primary">{totalOdds.toFixed(2)}</span>
          </div>
        )}
        <Input type="number" placeholder="Monto a apostar (CUP)" value={stake} onChange={e => setStake(e.target.value)} className="h-8 text-sm" min="1" />
        <Input placeholder="Código promocional (opcional)" value={promotionCode} onChange={e => setPromotionCode(e.target.value.toUpperCase())} className="h-8 text-sm" maxLength={32} />
        {stakeNum > 0 && (
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Ganancia potencial</span>
            <span className="font-bold text-primary">${potentialWin.toFixed(2)}</span>
          </div>
        )}
        <Button className="w-full h-8 text-sm" onClick={handlePlaceBet} disabled={isSubmitting}>
          {isSubmitting ? "Procesando..." : "Apostar"}
        </Button>
      </div>
    </div>
  );
}
