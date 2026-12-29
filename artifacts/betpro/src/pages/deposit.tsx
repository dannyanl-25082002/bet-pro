import { useState, useRef } from "react";
import { useLocation } from "wouter";
import Layout from "@/components/layout";
import { useCreateDeposit, useGetPaymentInfo } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetDepositsQueryKey } from "@workspace/api-client-react";
import { CheckCircle, Copy, CreditCard, Smartphone, Wallet, Bitcoin, AlertCircle, ImagePlus, X } from "lucide-react";
import { cn } from "@/lib/utils";

type PaymentInfo = {
  financialRules?: { minDeposit: number; minWithdrawal: number; depositFeePercent: number; withdrawalFeePercent: number };
  transfermovil?: { enabled?: boolean; cardNumber?: string; holderName?: string; bank?: string; instructions?: string };
  enzona?: { enabled?: boolean; accountNumber?: string; holderName?: string; instructions?: string };
  saldoMovil?: { enabled?: boolean; phone?: string; holderName?: string; carrier?: string; instructions?: string };
  crypto?: { enabled?: boolean; btcAddress?: string; usdtTrc20?: string; usdtErc20?: string; instructions?: string };
};

const ALL_METHODS = [
  { id: "transfermovil", label: "Transfermóvil", Icon: CreditCard, color: "text-primary", bg: "bg-primary/10", borderActive: "border-primary" },
  { id: "enzona", label: "EnZona", Icon: Wallet, color: "text-blue-400", bg: "bg-blue-500/10", borderActive: "border-blue-500" },
  { id: "saldo_movil", label: "Saldo Móvil", Icon: Smartphone, color: "text-green-400", bg: "bg-green-500/10", borderActive: "border-green-500" },
  { id: "crypto", label: "Criptomonedas", Icon: Bitcoin, color: "text-yellow-400", bg: "bg-yellow-500/10", borderActive: "border-yellow-500" },
];

function CopyBtn({ text }: { text: string }) {
  const { toast } = useToast();
  return (
    <button type="button" onClick={() => { navigator.clipboard.writeText(text); toast({ title: "Copiado al portapapeles" }); }}
      className="p-1.5 hover:bg-muted rounded ml-2 flex-shrink-0">
      <Copy className="w-3.5 h-3.5 text-muted-foreground" />
    </button>
  );
}

function InfoRow({ label, value }: { label: string; value?: string }) {
  if (!value) return null;
  return (
    <div className="flex items-start justify-between py-1.5 border-b border-border/50 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="font-mono font-semibold text-sm break-all">{value}</p>
      </div>
      <CopyBtn text={value} />
    </div>
  );
}

// Reduce la captura a ≤1280 px y la recomprime como JPEG para que el comprobante pese unos cientos de KB.
const MAX_PROOF_CHARS = 900_000;
function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("canvas"));
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let quality = 0.8;
      let data = canvas.toDataURL("image/jpeg", quality);
      while (data.length > MAX_PROOF_CHARS && quality > 0.3) {
        quality -= 0.1;
        data = canvas.toDataURL("image/jpeg", quality);
      }
      if (data.length > MAX_PROOF_CHARS) return reject(new Error("too-large"));
      resolve(data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image"));
    };
    img.src = url;
  });
}

export default function DepositPage() {
  const [method, setMethod] = useState("");
  const [cryptoCoin, setCryptoCoin] = useState<"btc" | "usdt_trc20" | "usdt_erc20">("btc");
  const [form, setForm] = useState({ amount: "", fromPhone: "", reference: "", txHash: "", notes: "" });
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { data: rawPaymentInfo } = useGetPaymentInfo();
  const pi = rawPaymentInfo as PaymentInfo | undefined;
  const createDeposit = useCreateDeposit();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, navigate] = useLocation();

  const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm(f => ({ ...f, [key]: e.target.value }));

  const rules = pi?.financialRules ?? { minDeposit: 200, minWithdrawal: 300, depositFeePercent: 10, withdrawalFeePercent: 30 };
  const depositAmount = Number(form.amount) || 0;
  const depositFee = Math.round(depositAmount * rules.depositFeePercent) / 100;
  const depositNet = Math.max(0, depositAmount - depositFee);

  const enabledMethods = ALL_METHODS.filter(m => {
    if (!pi) return false;
    if (m.id === "transfermovil") return pi.transfermovil?.enabled;
    if (m.id === "enzona") return pi.enzona?.enabled;
    if (m.id === "saldo_movil") return pi.saldoMovil?.enabled;
    if (m.id === "crypto") return pi.crypto?.enabled;
    return false;
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ title: "Archivo no válido", description: "Adjunta una imagen (JPG, PNG o WebP)", variant: "destructive" });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast({ title: "Imagen muy grande", description: "El archivo debe ser menor a 10MB", variant: "destructive" });
      return;
    }
    try {
      setProofImage(await compressImage(file));
    } catch {
      toast({ title: "No se pudo procesar la imagen", description: "Prueba con otra captura o una de menor resolución", variant: "destructive" });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.amount || !method) {
      toast({ title: "Selecciona un método e ingresa el monto", variant: "destructive" }); return;
    }
    if (!proofImage) {
      toast({ title: "Captura de pantalla requerida", description: "Debes adjuntar el comprobante de la transacción", variant: "destructive" }); return;
    }
    if (method === "crypto" && !form.txHash) {
      toast({ title: "Ingresa el hash de la transacción", variant: "destructive" }); return;
    }
    if (method !== "crypto" && (!form.fromPhone || !form.reference)) {
      toast({ title: "Ingresa tu teléfono y número de referencia", variant: "destructive" }); return;
    }
    try {
      await createDeposit.mutateAsync({
        data: {
          amount: parseFloat(form.amount),
          method: method as any,
          fromPhone: method !== "crypto" ? form.fromPhone : undefined,
          reference: method !== "crypto" ? form.reference : undefined,
          txHash: method === "crypto" ? form.txHash : undefined,
          proofImageUrl: proofImage,
          notes: form.notes || undefined,
        },
      });
      queryClient.invalidateQueries({ queryKey: getGetDepositsQueryKey() });
      setSubmitted(true);
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error || "No se pudo enviar el depósito", variant: "destructive" });
    }
  };

  if (submitted) return (
    <Layout>
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <CheckCircle className="w-16 h-16 text-primary mx-auto" />
        <h1 className="text-2xl font-bold">Solicitud enviada</h1>
        <p className="text-muted-foreground">Tu depósito ha sido registrado con el comprobante adjunto. El administrador revisará la captura y acreditará el saldo en tu cuenta.</p>
        <Button onClick={() => navigate("/wallet")} className="w-full">Ver mi billetera</Button>
      </div>
    </Layout>
  );

  return (
    <Layout>
      <div className="max-w-lg mx-auto px-4 py-6 space-y-6">
         <div><h1 className="text-2xl font-black">Depositar</h1><p className="text-sm text-muted-foreground mt-1">Los fondos aprobados solo podrán retirarse mediante este mismo método.</p></div>
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-1 text-sm">
          <p className="font-semibold">Comisión y mínimo de depósito</p>
          <p>Depósito mínimo: <strong>{rules.minDeposit.toFixed(2)} CUP</strong>.</p>
          <p>Se descuenta una comisión del <strong>{rules.depositFeePercent}%</strong> al aprobar el depósito.</p>
          <p>Ejemplo con los valores actuales: por {rules.minDeposit.toFixed(2)} CUP se descuentan {(rules.minDeposit * rules.depositFeePercent / 100).toFixed(2)} CUP y se acreditan {(rules.minDeposit * (1 - rules.depositFeePercent / 100)).toFixed(2)} CUP.</p>
          {depositAmount > 0 && <div className="border-t border-border/60 pt-2 mt-2 text-xs space-y-1"><p>Importe enviado: {depositAmount.toFixed(2)} CUP</p><p>Comisión ({rules.depositFeePercent}%): {depositFee.toFixed(2)} CUP</p><p className="font-bold text-foreground">Acreditación estimada: {depositNet.toFixed(2)} CUP</p></div>}
        </div>

        {/* Method selector */}
        <div>
          <Label className="mb-2 block text-sm">Método de pago</Label>
          {enabledMethods.length === 0 ? (
            <div className="flex items-center gap-2 p-4 bg-card border border-border rounded-lg text-sm text-muted-foreground">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              No hay métodos de pago disponibles. Contacta al administrador.
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {enabledMethods.map(m => (
                <button key={m.id} type="button" onClick={() => setMethod(m.id)}
                  className={cn(
                    "flex items-center gap-2 p-3 rounded-lg border text-sm font-medium transition-all text-left",
                    method === m.id
                      ? `${m.bg} ${m.borderActive} ${m.color}`
                      : "bg-card border-border text-muted-foreground hover:border-primary/40"
                  )}>
                  <m.Icon className={cn("w-4 h-4 flex-shrink-0", method === m.id ? m.color : "text-muted-foreground")} />
                  {m.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Admin-configured payment details */}
        {method === "transfermovil" && pi?.transfermovil && (
          <div className="bg-card border border-primary/30 rounded-lg p-4 space-y-1">
            <h3 className="text-sm font-semibold text-primary mb-2">Realiza la transferencia a:</h3>
            <InfoRow label="Número de tarjeta" value={pi.transfermovil.cardNumber} />
            <InfoRow label="Titular" value={pi.transfermovil.holderName} />
            <InfoRow label="Banco" value={pi.transfermovil.bank} />
            {pi.transfermovil.instructions && <p className="text-xs text-muted-foreground pt-2">{pi.transfermovil.instructions}</p>}
          </div>
        )}

        {method === "enzona" && pi?.enzona && (
          <div className="bg-card border border-blue-500/30 rounded-lg p-4 space-y-1">
            <h3 className="text-sm font-semibold text-blue-400 mb-2">Paga a través de EnZona a:</h3>
            <InfoRow label="Número de cuenta" value={pi.enzona.accountNumber} />
            <InfoRow label="Titular" value={pi.enzona.holderName} />
            {pi.enzona.instructions && <p className="text-xs text-muted-foreground pt-2">{pi.enzona.instructions}</p>}
          </div>
        )}

        {method === "saldo_movil" && pi?.saldoMovil && (
          <div className="bg-card border border-green-500/30 rounded-lg p-4 space-y-1">
            <h3 className="text-sm font-semibold text-green-400 mb-2">Envía el saldo a:</h3>
            <InfoRow label="Número de teléfono" value={pi.saldoMovil.phone} />
            <InfoRow label="Titular" value={pi.saldoMovil.holderName} />
            {pi.saldoMovil.carrier && <p className="text-xs text-muted-foreground">Operadora: {pi.saldoMovil.carrier}</p>}
            {pi.saldoMovil.instructions && <p className="text-xs text-muted-foreground pt-2">{pi.saldoMovil.instructions}</p>}
          </div>
        )}

        {method === "crypto" && pi?.crypto && (
          <div className="bg-card border border-yellow-500/30 rounded-lg p-4 space-y-3">
            <h3 className="text-sm font-semibold text-yellow-400 mb-1">Selecciona la criptomoneda:</h3>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: "btc" as const, label: "Bitcoin", sub: "BTC", available: !!pi.crypto?.btcAddress },
                  { id: "usdt_trc20" as const, label: "USDT TRC20", sub: "TRON", available: !!pi.crypto?.usdtTrc20 },
                  { id: "usdt_erc20" as const, label: "USDT ERC20", sub: "ETH", available: !!pi.crypto?.usdtErc20 },
                ] as const
              ).filter(c => c.available).map(c => (
                <button key={c.id} type="button" onClick={() => setCryptoCoin(c.id)}
                  className={cn("flex flex-col items-center py-2 px-1 rounded-lg border text-center transition-all",
                    cryptoCoin === c.id
                      ? "bg-yellow-500/10 border-yellow-500 text-yellow-400"
                      : "bg-card border-border text-muted-foreground hover:border-yellow-500/40")}>
                  <span className="text-xs font-bold">{c.label}</span>
                  <span className="text-[10px] opacity-60">{c.sub}</span>
                </button>
              ))}
            </div>
            {cryptoCoin === "btc" && <InfoRow label="Dirección Bitcoin" value={pi.crypto.btcAddress} />}
            {cryptoCoin === "usdt_trc20" && <InfoRow label="Dirección USDT (TRC20 / TRON)" value={pi.crypto.usdtTrc20} />}
            {cryptoCoin === "usdt_erc20" && <InfoRow label="Dirección USDT (ERC20 / ETH)" value={pi.crypto.usdtErc20} />}
            {pi.crypto.instructions && <p className="text-xs text-muted-foreground">{pi.crypto.instructions}</p>}
          </div>
        )}

        {/* Confirmation form */}
        {method && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1">
              <Label htmlFor="amount">Monto (CUP) *</Label>
              <Input id="amount" type="number" min={rules.minDeposit} step="0.01" placeholder={String(rules.minDeposit)} value={form.amount} onChange={set("amount")} required />
            </div>

            {method !== "crypto" ? (
              <>
                <div className="space-y-1">
                  <Label htmlFor="fromPhone">Tu número de teléfono *</Label>
                  <Input id="fromPhone" placeholder="5300000000" value={form.fromPhone} onChange={set("fromPhone")} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="reference">Número de referencia / confirmación *</Label>
                  <Input id="reference" placeholder="ej. TM20240101123456" value={form.reference} onChange={set("reference")} required />
                  <p className="text-xs text-muted-foreground">El código que aparece en el comprobante de la transacción</p>
                </div>
              </>
            ) : (
              <div className="space-y-1">
                <Label htmlFor="txHash">Hash de la transacción (TxID) *</Label>
                <Input id="txHash" className="font-mono text-xs" placeholder="0x... o txid..." value={form.txHash} onChange={set("txHash")} required />
                <p className="text-xs text-muted-foreground">El Transaction ID de tu envío en blockchain</p>
              </div>
            )}

            {/* Proof image upload */}
            <div className="space-y-2">
              <Label>Captura de pantalla del comprobante *</Label>
              {!proofImage ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full border-2 border-dashed border-border hover:border-primary/50 rounded-lg p-6 flex flex-col items-center gap-2 text-muted-foreground hover:text-foreground transition-colors"
                >
                  <ImagePlus className="w-8 h-8" />
                  <span className="text-sm font-medium">Toca para adjuntar captura</span>
                  <span className="text-xs">Foto del comprobante de pago · Máx 10MB</span>
                </button>
              ) : (
                <div className="relative">
                  <img src={proofImage} alt="Comprobante" className="w-full rounded-lg border border-border object-contain max-h-64" />
                  <button
                    type="button"
                    onClick={() => { setProofImage(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}
                    className="absolute top-2 right-2 bg-black/70 hover:bg-black rounded-full p-1"
                  >
                    <X className="w-4 h-4 text-white" />
                  </button>
                  <p className="text-xs text-primary mt-1 flex items-center gap-1">
                    <CheckCircle className="w-3 h-3" /> Comprobante adjunto
                  </p>
                </div>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFileChange}
              />
            </div>

            <div className="space-y-1">
              <Label htmlFor="notes">Notas (opcional)</Label>
              <Input id="notes" placeholder="Cualquier información adicional" value={form.notes} onChange={set("notes")} />
            </div>

            <div className="bg-muted/40 rounded-lg p-3 text-xs text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">¿Cómo funciona?</p>
              <p>1. Realiza el pago al número o dirección indicada arriba</p>
              <p>2. Toma una captura de pantalla del comprobante</p>
              <p>3. Adjunta la captura y envía esta solicitud</p>
              <p>4. El administrador revisará la captura y acreditará el saldo en tu cuenta</p>
            </div>

            <Button type="submit" className="w-full" disabled={createDeposit.isPending || !proofImage}>
              {createDeposit.isPending ? "Enviando..." : "Enviar solicitud con comprobante"}
            </Button>
          </form>
        )}
      </div>
    </Layout>
  );
}
