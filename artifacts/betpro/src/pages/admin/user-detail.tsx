import { useParams } from "wouter";
import { useGetAdminUser, useUpdateAdminUser, adjustUserBalance } from "@workspace/api-client-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { getGetAdminUsersQueryKey } from "@workspace/api-client-react";
import AdminLayout from "./layout";

const STATUSES = [
  { value: "active", label: "Activo" },
  { value: "suspended", label: "Suspendido" },
  { value: "banned", label: "Baneado" },
];

const PAYMENT_METHODS = [
  { value: "transfermovil", label: "Transfermóvil" },
  { value: "enzona", label: "EnZona" },
  { value: "saldo_movil", label: "Saldo Móvil" },
  { value: "crypto", label: "Criptomonedas" },
];

export default function AdminUserDetail() {
  const params = useParams<{ id: string }>();
  const userId = parseInt(params.id);
  const { data: user, isLoading, refetch } = useGetAdminUser(userId);
  const updateUser = useUpdateAdminUser();
  const adjustmentKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [adjustment, setAdjustment] = useState({ amount: "", reason: "", method: "transfermovil" });
  const [status, setStatus] = useState("");
  const [adjusting, setAdjusting] = useState(false);

  const u = user as any;

  const handleStatusChange = async () => {
    if (!status) return;
    if (status === "blocked" && !window.confirm(`¿Bloquear a ${u?.name ?? "este usuario"}?\n\nPerderá el acceso de inmediato, incluidas las sesiones abiertas.`)) return;
    try {
      await updateUser.mutateAsync({ id: userId, data: { status: status as any } });
      refetch();
      queryClient.invalidateQueries({ queryKey: getGetAdminUsersQueryKey() });
      toast({ title: "Estado actualizado" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error, variant: "destructive" });
    }
  };

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = parseFloat(adjustment.amount);
    if (!Number.isFinite(amount) || amount === 0) {
      toast({ title: "Monto no válido", description: "Indica un monto distinto de cero (negativo para restar)", variant: "destructive" });
      return;
    }
    if (!adjustment.reason.trim()) {
      toast({ title: "Falta el motivo", description: "Todo ajuste de saldo debe quedar justificado", variant: "destructive" });
      return;
    }
    if (!window.confirm(`${amount > 0 ? "Sumar" : "Restar"} $${Math.abs(amount).toFixed(2)} al saldo de ${u?.name ?? "este usuario"} (${adjustment.method}).\n\nMotivo: ${adjustment.reason.trim()}\n\nQuedará registrado en la auditoría.`)) return;
    try {
      setAdjusting(true);
      const payload = { amount: Math.abs(amount), type: amount >= 0 ? "add" as const : "subtract" as const, reason: adjustment.reason.trim(), method: adjustment.method as any };
      const fingerprint = JSON.stringify(payload);
      if (!adjustmentKey.current || adjustmentKey.current.fingerprint !== fingerprint) {
        adjustmentKey.current = { fingerprint, key: crypto.randomUUID() };
      }
      await adjustUserBalance(userId, payload, { headers: { "Idempotency-Key": adjustmentKey.current.key } });
      adjustmentKey.current = null;
      refetch();
      setAdjustment({ amount: "", reason: "", method: "transfermovil" });
      toast({ title: "Saldo ajustado" });
    } catch (err: any) {
      toast({ title: "Error", description: err?.data?.error ?? err?.message, variant: "destructive" });
    } finally {
      setAdjusting(false);
    }
  };

  if (isLoading) return <AdminLayout><div className="animate-pulse space-y-4">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-xl h-32" />)}</div></AdminLayout>;

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-2xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-primary/20 flex items-center justify-center text-xl font-black text-primary">{u?.name?.[0]}</div>
          <div>
            <h1 className="text-xl font-black">{u?.name}</h1>
            <p className="text-sm text-muted-foreground">{u?.email} · @{u?.username}</p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {[
            { label: "Saldo", value: `$${Number(u?.balance ?? 0).toFixed(2)}`, color: "text-primary" },
            { label: "Total apuestas", value: u?.totalBets ?? 0, color: "text-foreground" },
            { label: "Total depositado", value: `$${Number(u?.totalDeposited ?? 0).toFixed(2)}`, color: "text-foreground" },
          ].map(s => (
            <div key={s.label} className="bg-card border border-border rounded-lg p-3 text-center">
              <p className={`text-2xl font-black ${s.color}`}>{s.value}</p>
              <p className="text-xs text-muted-foreground mt-0.5">{s.label}</p>
            </div>
          ))}
        </div>

        <div className="bg-card border border-border rounded-xl p-4 space-y-3">
          <h2 className="font-semibold text-sm">Estado de la cuenta</h2>
          <div className="flex items-center gap-2">
            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${u?.status === "active" ? "bg-primary/20 text-primary" : "bg-destructive/20 text-destructive"}`}>
              {u?.status}
            </span>
          </div>
          <div className="flex gap-2">
            <select value={status} onChange={e => setStatus(e.target.value)} className="flex-1 bg-muted border border-border rounded px-3 py-2 text-sm">
              <option value="">Seleccionar estado...</option>
              {STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
            <Button size="sm" onClick={handleStatusChange} disabled={!status || updateUser.isPending}>Aplicar</Button>
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl p-4 space-y-3">
          <h2 className="font-semibold text-sm">Ajustar saldo</h2>
          <form onSubmit={handleAdjust} className="space-y-3">
            <div className="space-y-1">
              <Label>Monto (positivo para agregar, negativo para quitar)</Label>
              <Input type="number" placeholder="-100 o 100" value={adjustment.amount} onChange={e => setAdjustment(a => ({ ...a, amount: e.target.value }))} required />
            </div>
            <div className="space-y-1">
              <Label>Razon del ajuste</Label>
              <Input placeholder="Ej: Bonus de bienvenida" value={adjustment.reason} onChange={e => setAdjustment(a => ({ ...a, reason: e.target.value }))} required />
            </div>
            <div className="space-y-1">
              <Label>Método de origen</Label>
              <select value={adjustment.method} onChange={e => setAdjustment(a => ({ ...a, method: e.target.value }))} className="w-full bg-muted border border-border rounded px-3 py-2 text-sm">
                {PAYMENT_METHODS.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
              <p className="text-xs text-muted-foreground">El saldo ajustado solo podrá retirarse mediante este método.</p>
            </div>
            <Button type="submit" size="sm" variant="outline" disabled={adjusting}>
              {adjusting ? "Ajustando..." : "Ajustar saldo"}
            </Button>
          </form>
        </div>
      </div>
    </AdminLayout>
  );
}
