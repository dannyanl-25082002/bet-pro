import { useState, useEffect } from "react";
import { useGetAdminPaymentInfo, useUpdateAdminPaymentInfo } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CreditCard, Smartphone, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";

type PaymentForm = {
  financialRules: { minDeposit: number; minWithdrawal: number; depositFeePercent: number; withdrawalFeePercent: number };
  transfermovil: { enabled: boolean; cardNumber: string; holderName: string; bank: string; instructions: string };
  enzona: { enabled: boolean; accountNumber: string; holderName: string; instructions: string };
  saldoMovil: { enabled: boolean; phone: string; holderName: string; carrier: string; instructions: string };
};

const DEFAULTS: PaymentForm = {
  financialRules: { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 },
  transfermovil: { enabled: false, cardNumber: "", holderName: "", bank: "", instructions: "Realiza la transferencia al número de tarjeta indicado y guarda el comprobante." },
  enzona: { enabled: false, accountNumber: "", holderName: "", instructions: "Paga desde tu app EnZona al número de cuenta indicado." },
  saldoMovil: { enabled: false, phone: "", holderName: "", carrier: "ETECSA", instructions: "Envía el saldo al número de teléfono indicado." },
};

export default function AdminPaymentSettings() {
  const { data, isLoading, isError, refetch } = useGetAdminPaymentInfo();
  const updatePaymentInfo = useUpdateAdminPaymentInfo();
  const { toast } = useToast();
  const [form, setForm] = useState<PaymentForm>(DEFAULTS);

  useEffect(() => {
    if (data) {
      const d = data as any;
      setForm({
        financialRules: { ...DEFAULTS.financialRules, ...(d.financialRules ?? {}) },
        transfermovil: { ...DEFAULTS.transfermovil, ...d.transfermovil },
        enzona: { ...DEFAULTS.enzona, ...d.enzona },
        saldoMovil: { ...DEFAULTS.saldoMovil, ...d.saldoMovil },
      });
    }
  }, [data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updatePaymentInfo.mutateAsync({ data: form as any });
      refetch();
      toast({ title: "Configuración de pagos guardada" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  const setField = (method: keyof PaymentForm, field: string, value: any) =>
    setForm(f => ({ ...f, [method]: { ...f[method], [field]: value } }));

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="text-2xl font-black">Métodos de depósito</h1>
          <p className="text-muted-foreground text-sm mt-1">Configura las cuentas receptoras que se mostrarán al usuario al solicitar un depósito. No se procesa ningún pago automáticamente.</p>
        </div>

        {isLoading && <p className="text-sm text-muted-foreground">Cargando la configuración guardada...</p>}
        {isError && <p className="text-sm text-destructive">No se pudo cargar la configuración. No guardes cambios hasta poder consultar los datos actuales.</p>}
        <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-1">
          <h2 className="font-semibold text-sm">Cómo funcionan los retiros</h2>
          <p className="text-xs text-muted-foreground">El usuario solicita el retiro usando el mismo método con el que depositó, indica su destino y queda pendiente de revisión. En el panel, abre Retiros para aprobar, rechazar o marcar como pagado manualmente.</p>
        </div>

        <form onSubmit={handleSave} className="space-y-6">
          <section className="rounded-xl border border-primary/30 bg-card p-5 space-y-4">
            <div>
              <h2 className="font-bold text-base">Comisiones y límites financieros</h2>
              <p className="text-xs text-muted-foreground">Se aplican automáticamente al crear cada solicitud. Los cambios no modifican solicitudes pendientes ni el historial.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1"><Label>Mínimo de depósito (CUP)</Label><Input type="number" min="0.01" step="0.01" value={form.financialRules.minDeposit} onChange={e => setForm(v => ({ ...v, financialRules: { ...v.financialRules, minDeposit: Number(e.target.value) } }))} /></div>
              <div className="space-y-1"><Label>Comisión de depósito (%)</Label><Input type="number" min="0" max="100" step="0.01" value={form.financialRules.depositFeePercent} onChange={e => setForm(v => ({ ...v, financialRules: { ...v.financialRules, depositFeePercent: Number(e.target.value) } }))} /></div>
              <div className="space-y-1"><Label>Mínimo de retiro (CUP)</Label><Input type="number" min="0.01" step="0.01" value={form.financialRules.minWithdrawal} onChange={e => setForm(v => ({ ...v, financialRules: { ...v.financialRules, minWithdrawal: Number(e.target.value) } }))} /></div>
              <div className="space-y-1"><Label>Comisión de retiro (%)</Label><Input type="number" min="0" max="100" step="0.01" value={form.financialRules.withdrawalFeePercent} onChange={e => setForm(v => ({ ...v, financialRules: { ...v.financialRules, withdrawalFeePercent: Number(e.target.value) } }))} /></div>
            </div>
            <div className="rounded-lg bg-muted/40 p-3 text-xs text-muted-foreground">Con los valores configurados: un depósito mínimo de {form.financialRules.minDeposit.toFixed(2)} CUP acredita {(form.financialRules.minDeposit * (1 - form.financialRules.depositFeePercent / 100)).toFixed(2)} CUP; un retiro mínimo de {form.financialRules.minWithdrawal.toFixed(2)} CUP paga {(form.financialRules.minWithdrawal * (1 - form.financialRules.withdrawalFeePercent / 100)).toFixed(2)} CUP.</div>
          </section>

          {/* TRANSFERMÓVIL */}
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-primary/10 rounded-lg flex items-center justify-center">
                  <CreditCard className="w-4 h-4 text-primary" />
                </div>
                <div>
                  <h2 className="font-bold text-base">Transfermóvil</h2>
                  <p className="text-xs text-muted-foreground">Transferencia bancaria mediante Transfermóvil</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{form.transfermovil.enabled ? "Activo" : "Inactivo"}</span>
                <Switch checked={form.transfermovil.enabled} onCheckedChange={v => setField("transfermovil", "enabled", v)} />
              </div>
            </div>
            <div className={cn("space-y-3", !form.transfermovil.enabled && "opacity-50 pointer-events-none")}>
              <div className="space-y-1">
                <Label>Número de tarjeta bancaria *</Label>
                <Input value={form.transfermovil.cardNumber} onChange={e => setField("transfermovil", "cardNumber", e.target.value)} placeholder="9204 xxxx xxxx xxxx" />
                <p className="text-xs text-muted-foreground">Número de 16 dígitos de la tarjeta receptora</p>
              </div>
              <div className="space-y-1">
                <Label>Nombre del titular *</Label>
                <Input value={form.transfermovil.holderName} onChange={e => setField("transfermovil", "holderName", e.target.value)} placeholder="Nombre completo" />
              </div>
              <div className="space-y-1">
                <Label>Banco *</Label>
                <Input value={form.transfermovil.bank} onChange={e => setField("transfermovil", "bank", e.target.value)} placeholder="ej. Banco Popular de Ahorro" />
              </div>
              <div className="space-y-1">
                <Label>Instrucciones para el usuario</Label>
                <Textarea rows={2} value={form.transfermovil.instructions} onChange={e => setField("transfermovil", "instructions", e.target.value)} />
              </div>
            </div>
          </div>

          {/* ENZONA */}
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-blue-500/10 rounded-lg flex items-center justify-center">
                  <Wallet className="w-4 h-4 text-blue-400" />
                </div>
                <div>
                  <h2 className="font-bold text-base">EnZona</h2>
                  <p className="text-xs text-muted-foreground">Pago mediante billetera EnZona</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{form.enzona.enabled ? "Activo" : "Inactivo"}</span>
                <Switch checked={form.enzona.enabled} onCheckedChange={v => setField("enzona", "enabled", v)} />
              </div>
            </div>
            <div className={cn("space-y-3", !form.enzona.enabled && "opacity-50 pointer-events-none")}>
              <div className="space-y-1">
                <Label>Número de cuenta EnZona *</Label>
                <Input value={form.enzona.accountNumber} onChange={e => setField("enzona", "accountNumber", e.target.value)} placeholder="ej. 5350 xxxx xxxx xxxx" />
                <p className="text-xs text-muted-foreground">Número al que el usuario realizará el pago</p>
              </div>
              <div className="space-y-1">
                <Label>Nombre del titular *</Label>
                <Input value={form.enzona.holderName} onChange={e => setField("enzona", "holderName", e.target.value)} placeholder="Nombre completo" />
              </div>
              <div className="space-y-1">
                <Label>Instrucciones para el usuario</Label>
                <Textarea rows={2} value={form.enzona.instructions} onChange={e => setField("enzona", "instructions", e.target.value)} />
              </div>
            </div>
          </div>

          {/* SALDO MÓVIL */}
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-green-500/10 rounded-lg flex items-center justify-center">
                  <Smartphone className="w-4 h-4 text-green-400" />
                </div>
                <div>
                  <h2 className="font-bold text-base">Saldo Móvil</h2>
                  <p className="text-xs text-muted-foreground">Envío de saldo móvil ETECSA</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{form.saldoMovil.enabled ? "Activo" : "Inactivo"}</span>
                <Switch checked={form.saldoMovil.enabled} onCheckedChange={v => setField("saldoMovil", "enabled", v)} />
              </div>
            </div>
            <div className={cn("space-y-3", !form.saldoMovil.enabled && "opacity-50 pointer-events-none")}>
              <div className="space-y-1">
                <Label>Número de teléfono *</Label>
                <Input value={form.saldoMovil.phone} onChange={e => setField("saldoMovil", "phone", e.target.value)} placeholder="ej. 5300000000" />
                <p className="text-xs text-muted-foreground">Número receptor del saldo móvil</p>
              </div>
              <div className="space-y-1">
                <Label>Nombre del titular *</Label>
                <Input value={form.saldoMovil.holderName} onChange={e => setField("saldoMovil", "holderName", e.target.value)} placeholder="Nombre completo" />
              </div>
              <div className="space-y-1">
                <Label>Operadora</Label>
                <Input value={form.saldoMovil.carrier} onChange={e => setField("saldoMovil", "carrier", e.target.value)} placeholder="ETECSA" />
              </div>
              <div className="space-y-1">
                <Label>Instrucciones para el usuario</Label>
                <Textarea rows={2} value={form.saldoMovil.instructions} onChange={e => setField("saldoMovil", "instructions", e.target.value)} />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-1">
            <h2 className="font-semibold text-sm">Criptomonedas no habilitadas</h2>
            <p className="text-xs text-muted-foreground">La operación actual de BetPro está limitada a Cuba. Los depósitos y retiros cripto permanecen desactivados.</p>
          </div>

          <Button type="submit" disabled={isLoading || isError || updatePaymentInfo.isPending} className="w-full">
            {updatePaymentInfo.isPending ? "Guardando..." : "Guardar configuración de pagos"}
          </Button>
        </form>
      </div>
    </AdminLayout>
  );
}
