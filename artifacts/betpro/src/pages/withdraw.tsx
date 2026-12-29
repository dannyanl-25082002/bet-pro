import { useState } from "react";
import { useLocation } from "wouter";
import Layout from "@/components/layout";
import { createWithdrawal as submitWithdrawal, useGetWallet, useGetPaymentInfo } from "@workspace/api-client-react";
import { fingerprintFinancialRequest, getFinancialRequestKey, clearFinancialRequestKey } from "@/lib/financial-request-idempotency";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetWithdrawalsQueryKey, getGetWalletQueryKey } from "@workspace/api-client-react";
import { CheckCircle } from "lucide-react";
import { cn } from "@/lib/utils";

const METHODS = [
  { id: "transfermovil", label: "Transfermóvil", icon: "📱" },
  { id: "enzona", label: "EnZona", icon: "💳" },
  { id: "saldo_movil", label: "Saldo Móvil", icon: "📲" },
  { id: "crypto", label: "Cripto", icon: "₿" },
];

export default function WithdrawPage() {
  const [method, setMethod] = useState("transfermovil");
  const [form, setForm] = useState({ amount: "", toPhone: "", holderName: "", notes: "" });
  const [submitted, setSubmitted] = useState(false);
  const { data: wallet } = useGetWallet();
  const { data: paymentInfo } = useGetPaymentInfo();
  const rules = (paymentInfo as any)?.financialRules ?? { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 };
  const withdrawalAmount = Number(form.amount) || 0;
  const withdrawalFee = Math.round(withdrawalAmount * rules.withdrawalFeePercent) / 100;
  const withdrawalNet = Math.max(0, withdrawalAmount - withdrawalFee);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  const balance = Number((wallet as any)?.balance ?? 0);
  const methodBalances = ((wallet as any)?.paymentBalances ?? []) as Array<{ method: string; availableBalance: number }>;
  const availableMethods = METHODS.filter(item => methodBalances.some(balanceItem => balanceItem.method === item.id && Number(balanceItem.availableBalance) > 0));
  const selectedMethod = availableMethods.some(item => item.id === method) ? method : availableMethods[0]?.id ?? method;
  const selectedMethodBalance = Number(methodBalances.find(item => item.method === selectedMethod)?.availableBalance ?? 0);
  const selectedMethodConfig = METHODS.find(item => item.id === selectedMethod);
  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast({ title: "Monto no válido", description: "Introduce un monto mayor que cero.", variant: "destructive" });
      return;
    }
    if (amount > selectedMethodBalance) {
      toast({ title: "Saldo insuficiente para este método", description: `Disponible por ${selectedMethodConfig?.label}: $${selectedMethodBalance.toFixed(2)}`, variant: "destructive" });
      return;
    }
    const payload = { amount, method: selectedMethod as any, toPhone: form.toPhone, holderName: form.holderName, notes: form.notes || undefined };
    setIsSubmitting(true);
    let fingerprint: string | undefined;
    try {
      fingerprint = await fingerprintFinancialRequest(payload);
      const idempotencyKey = getFinancialRequestKey("withdrawal", fingerprint);
      await submitWithdrawal(payload, { headers: { "Idempotency-Key": idempotencyKey } });
      clearFinancialRequestKey("withdrawal", fingerprint);
      queryClient.invalidateQueries({ queryKey: getGetWithdrawalsQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetWalletQueryKey() });
      setSubmitted(true);
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error || "No se pudo procesar el retiro", variant: "destructive" });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submitted) return (
    <Layout>
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <CheckCircle className="w-16 h-16 text-primary mx-auto" />
        <h1 className="text-2xl font-bold">Retiro solicitado</h1>
        <p className="text-muted-foreground">Tu solicitud fue registrada y sera procesada en breve.</p>
        <Button onClick={() => navigate("/wallet")} className="w-full">Ver mi billetera</Button>
      </div>
    </Layout>
  );

  return (
    <Layout>
      <div className="max-w-lg mx-auto px-4 py-6 space-y-6">
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-1 text-sm">
          <p className="font-semibold">Comisión y mínimo de retiro</p>
          <p>Retiro mínimo: <strong>{Number(rules.minWithdrawal).toFixed(2)} CUP</strong>.</p>
          <p>Se descuenta una comisión del <strong>{rules.withdrawalFeePercent}%</strong> del importe solicitado.</p>
          <p>Ejemplo con los valores actuales: al solicitar {Number(rules.minWithdrawal).toFixed(2)} CUP se descuentan {Number(rules.minWithdrawal).toFixed(2)} CUP del saldo; la comisión es {(rules.minWithdrawal * rules.withdrawalFeePercent / 100).toFixed(2)} CUP y recibirás {(rules.minWithdrawal * (1 - rules.withdrawalFeePercent / 100)).toFixed(2)} CUP.</p>
          {withdrawalAmount > 0 && <div className="border-t border-border/60 pt-2 mt-2 text-xs space-y-1"><p>Importe descontado del saldo: {withdrawalAmount.toFixed(2)} CUP</p><p>Comisión ({rules.withdrawalFeePercent}%): {withdrawalFee.toFixed(2)} CUP</p><p className="font-bold text-foreground">Importe neto a recibir: {withdrawalNet.toFixed(2)} CUP</p></div>}
        </div>
        <div>
          <h1 className="text-2xl font-black">Retirar</h1>
          <p className="text-muted-foreground text-sm">Saldo total disponible: <span className="text-primary font-bold">${balance.toFixed(2)}</span></p>
        </div>
        <div>
          <Label className="mb-2 block">Metodo de cobro</Label>
          {availableMethods.length === 0 ? <p className="text-sm text-muted-foreground rounded-lg border border-border p-4">No tienes saldo disponible asociado a un método de retiro. Primero realiza y espera la aprobación de un depósito.</p> : <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {availableMethods.map(m => (
              <button key={m.id} onClick={() => setMethod(m.id)}
                className={cn("flex flex-col items-center gap-1 p-3 rounded-lg border text-xs font-medium transition-all", selectedMethod === m.id ? "bg-primary/10 border-primary text-primary" : "bg-card border-border text-muted-foreground hover:border-primary/40")}>
                <span className="text-2xl">{m.icon}</span>
                {m.label}
              </button>
            ))}
          </div>}
          {availableMethods.length > 0 && <p className="text-xs text-muted-foreground mt-2">Solo puedes retirar fondos del mismo método con el que fueron depositados.</p>}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="amount">Monto a retirar (CUP) *</Label>
            <Input id="amount" type="number" min={rules.minWithdrawal} max={selectedMethodBalance} placeholder={String(rules.minWithdrawal)} value={form.amount} onChange={set("amount")} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="toPhone">{selectedMethod === "crypto" ? "Dirección de billetera destino *" : "Número de teléfono destino *"}</Label>
            <Input id="toPhone" placeholder={selectedMethod === "crypto" ? "Dirección de billetera" : "5300000000"} value={form.toPhone} onChange={set("toPhone")} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="holderName">{selectedMethod === "crypto" ? "Red o nombre del titular *" : "Nombre del titular *"}</Label>
            <Input id="holderName" placeholder={selectedMethod === "crypto" ? "Red de la dirección (ej.: TRC20)" : "Juan García"} value={form.holderName} onChange={set("holderName")} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="notes">Notas (opcional)</Label>
            <Input id="notes" placeholder="Informacion adicional" value={form.notes} onChange={set("notes")} />
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? "Procesando..." : "Solicitar retiro"}
          </Button>
        </form>
      </div>
    </Layout>
  );
}
