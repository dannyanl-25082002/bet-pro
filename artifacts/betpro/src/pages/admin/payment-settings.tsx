import { useState, useEffect } from "react";
import { useGetAdminPaymentInfo, useUpdateAdminPaymentInfo } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CreditCard, Smartphone, Wallet, Bitcoin } from "lucide-react";
import { cn } from "@/lib/utils";

type PaymentForm = {
  transfermovil: { enabled: boolean; cardNumber: string; holderName: string; bank: string; instructions: string };
  enzona: { enabled: boolean; accountNumber: string; holderName: string; instructions: string };
  saldoMovil: { enabled: boolean; phone: string; holderName: string; carrier: string; instructions: string };
  crypto: { enabled: boolean; btcAddress: string; usdtTrc20: string; usdtErc20: string; instructions: string };
};

const DEFAULTS: PaymentForm = {
  transfermovil: { enabled: false, cardNumber: "", holderName: "", bank: "", instructions: "Realiza la transferencia al número de tarjeta indicado y guarda el comprobante." },
  enzona: { enabled: false, accountNumber: "", holderName: "", instructions: "Paga desde tu app EnZona al número de cuenta indicado." },
  saldoMovil: { enabled: false, phone: "", holderName: "", carrier: "ETECSA", instructions: "Envía el saldo al número de teléfono indicado." },
  crypto: { enabled: false, btcAddress: "", usdtTrc20: "", usdtErc20: "", instructions: "Envía la cantidad exacta a la dirección indicada y proporciona el hash de la transacción." },
};

export default function AdminPaymentSettings() {
  const { data, refetch } = useGetAdminPaymentInfo();
  const updatePaymentInfo = useUpdateAdminPaymentInfo();
  const { toast } = useToast();
  const [form, setForm] = useState<PaymentForm>(DEFAULTS);

  useEffect(() => {
    if (data) {
      const d = data as any;
      setForm({
        transfermovil: { ...DEFAULTS.transfermovil, ...d.transfermovil },
        enzona: { ...DEFAULTS.enzona, ...d.enzona },
        saldoMovil: { ...DEFAULTS.saldoMovil, ...d.saldoMovil },
        crypto: { ...DEFAULTS.crypto, ...d.crypto },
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
          <h1 className="text-2xl font-black">Configuración de Métodos de Pago</h1>
          <p className="text-muted-foreground text-sm mt-1">Define los datos de cada método. Los usuarios verán estos datos al depositar.</p>
        </div>

        <form onSubmit={handleSave} className="space-y-6">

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

          {/* CRYPTO */}
          <div className="bg-card border border-yellow-500/20 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 bg-yellow-500/10 rounded-lg flex items-center justify-center">
                  <Bitcoin className="w-4 h-4 text-yellow-400" />
                </div>
                <div>
                  <h2 className="font-bold text-base">Criptomonedas</h2>
                  <p className="text-xs text-muted-foreground">Bitcoin y USDT — único método externo</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{form.crypto.enabled ? "Activo" : "Inactivo"}</span>
                <Switch checked={form.crypto.enabled} onCheckedChange={v => setField("crypto", "enabled", v)} />
              </div>
            </div>
            <div className={cn("space-y-3", !form.crypto.enabled && "opacity-50 pointer-events-none")}>
              <div className="space-y-1">
                <Label>Dirección Bitcoin (BTC)</Label>
                <Input value={form.crypto.btcAddress} onChange={e => setField("crypto", "btcAddress", e.target.value)} placeholder="bc1q..." className="font-mono text-sm" />
              </div>
              <div className="space-y-1">
                <Label>Dirección USDT — Red TRC20 (TRON)</Label>
                <Input value={form.crypto.usdtTrc20} onChange={e => setField("crypto", "usdtTrc20", e.target.value)} placeholder="T..." className="font-mono text-sm" />
              </div>
              <div className="space-y-1">
                <Label>Dirección USDT — Red ERC20 (Ethereum)</Label>
                <Input value={form.crypto.usdtErc20} onChange={e => setField("crypto", "usdtErc20", e.target.value)} placeholder="0x..." className="font-mono text-sm" />
              </div>
              <div className="space-y-1">
                <Label>Instrucciones para el usuario</Label>
                <Textarea rows={2} value={form.crypto.instructions} onChange={e => setField("crypto", "instructions", e.target.value)} />
              </div>
            </div>
          </div>

          <Button type="submit" disabled={updatePaymentInfo.isPending} className="w-full">
            {updatePaymentInfo.isPending ? "Guardando..." : "Guardar configuración de pagos"}
          </Button>
        </form>
      </div>
    </AdminLayout>
  );
}
