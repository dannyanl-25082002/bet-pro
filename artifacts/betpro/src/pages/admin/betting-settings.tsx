import { useEffect, useState } from "react";
import AdminLayout from "./layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { useGetAdminBettingSettings, useUpdateAdminBettingSettings } from "@workspace/api-client-react";
import { ShieldCheck } from "lucide-react";

export default function AdminBettingSettings() {
  const { data } = useGetAdminBettingSettings();
  const update = useUpdateAdminBettingSettings();
  const { toast } = useToast();
  const [form, setForm] = useState({ minStake: "1", maxStake: "10000", maxPayout: "100000", maxEventExposure: "0", acceptOddsChanges: true });

  useEffect(() => { if (data) setForm({ minStake: String(data.minStake), maxStake: String(data.maxStake), maxPayout: String(data.maxPayout), maxEventExposure: String((data as any).maxEventExposure ?? 0), acceptOddsChanges: data.acceptOddsChanges }); }, [data]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await update.mutateAsync({ data: { minStake: Number(form.minStake), maxStake: Number(form.maxStake), maxPayout: Number(form.maxPayout), maxEventExposure: Number(form.maxEventExposure || 0), acceptOddsChanges: form.acceptOddsChanges } as any });
      toast({ title: "Configuración guardada" });
    } catch (err: any) { toast({ title: "No se pudo guardar", description: err?.data?.error || "Revisa los valores.", variant: "destructive" }); }
  };

  return <AdminLayout><div className="max-w-2xl space-y-6"><div><div className="flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-primary" /><h1 className="text-2xl font-black">Controles de apuestas</h1></div><p className="text-sm text-muted-foreground mt-1">Protege la operación con límites generales y control de cuotas.</p></div><form onSubmit={submit} className="bg-card border border-border rounded-xl p-6 space-y-5"><div className="grid sm:grid-cols-3 gap-4"><div className="space-y-1.5"><Label>Apuesta mínima</Label><Input type="number" min="0" step="0.01" value={form.minStake} onChange={e => setForm({ ...form, minStake: e.target.value })} /></div><div className="space-y-1.5"><Label>Apuesta máxima</Label><Input type="number" min="0" step="0.01" value={form.maxStake} onChange={e => setForm({ ...form, maxStake: e.target.value })} /></div><div className="space-y-1.5"><Label>Ganancia máxima</Label><Input type="number" min="0" step="0.01" value={form.maxPayout} onChange={e => setForm({ ...form, maxPayout: e.target.value })} /></div></div><div className="space-y-1.5"><Label>Exposición máxima por evento</Label><Input type="number" min="0" step="0.01" value={form.maxEventExposure} onChange={e => setForm({ ...form, maxEventExposure: e.target.value })} /><p className="text-xs text-muted-foreground">Suma máxima de ganancias potenciales pendientes en un mismo evento. 0 = sin límite.</p></div><div className="flex items-center justify-between rounded-lg border border-border p-4"><div><p className="font-semibold text-sm">Aceptar cambios de cuota</p><p className="text-xs text-muted-foreground">Activado: la apuesta se acepta con la cuota vigente. Desactivado: si la cuota cambió, se pide al usuario confirmar de nuevo.</p></div><Switch checked={form.acceptOddsChanges} onCheckedChange={checked => setForm({ ...form, acceptOddsChanges: checked })} /></div><Button type="submit" disabled={update.isPending}>{update.isPending ? "Guardando..." : "Guardar controles"}</Button></form></div></AdminLayout>;
}