import { useEffect, useState } from "react";
import AdminLayout from "./layout";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";

type Promotion = { id: number; code: string; title: string; description: string; odds_boost_percent: string; starts_at: string; ends_at: string; is_active: boolean; redemption_count: number };

const localDateTime = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export default function AdminPromotionsPage() {
  const [items, setItems] = useState<Promotion[]>([]);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const [form, setForm] = useState({ code: "", title: "", description: "", oddsBoostPercent: "10", startsAt: localDateTime(new Date()), endsAt: localDateTime(new Date(Date.now() + 7 * 86400000)), maxRedemptions: "", maxPerUser: "1", isActive: true });

  const load = async () => setItems(await customFetch<Promotion[]>("/api/promotions"));
  useEffect(() => { void load().catch(() => toast({ title: "No se pudieron cargar las promociones", variant: "destructive" })); }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await customFetch("/api/promotions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, code: form.code.toUpperCase(), oddsBoostPercent: Number(form.oddsBoostPercent), startsAt: new Date(form.startsAt).toISOString(), endsAt: new Date(form.endsAt).toISOString(), maxRedemptions: form.maxRedemptions ? Number(form.maxRedemptions) : null, maxPerUser: Number(form.maxPerUser) }) });
      toast({ title: "Promoción creada" });
      setForm(current => ({ ...current, code: "", title: "", description: "" }));
      await load();
    } catch (error: any) { toast({ title: "No se pudo crear", description: error?.data?.error || "Comprueba los datos.", variant: "destructive" }); }
    finally { setBusy(false); }
  };

  const toggle = async (item: Promotion) => {
    setBusy(true);
    try {
      await customFetch(`/api/promotions/${item.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isActive: !item.is_active }) });
      await load();
    } catch (error: any) { toast({ title: "No se pudo actualizar", description: error?.data?.error || "Inténtalo de nuevo.", variant: "destructive" }); }
    finally { setBusy(false); }
  };

  return <AdminLayout><div className="max-w-4xl space-y-6">
    <div><h1 className="text-2xl font-black">Promociones</h1><p className="text-sm text-muted-foreground">Crea campañas de mejora de cuota potencial con fechas y límites de uso.</p></div>
    <form onSubmit={create} className="bg-card border border-border rounded-xl p-5 space-y-4">
      <h2 className="font-bold">Nueva promoción</h2>
      <div className="grid sm:grid-cols-2 gap-3">
        <div className="space-y-1"><Label>Código</Label><Input required minLength={3} maxLength={32} value={form.code} onChange={e => setForm({ ...form, code: e.target.value.toUpperCase() })} /></div>
        <div className="space-y-1"><Label>Nombre</Label><Input required minLength={3} maxLength={100} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></div>
        <div className="space-y-1"><Label>Descripción</Label><Input maxLength={500} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></div>
        <div className="space-y-1"><Label>Mejora de ganancia potencial (%)</Label><Input required type="number" min="0.01" max="100" step="0.01" value={form.oddsBoostPercent} onChange={e => setForm({ ...form, oddsBoostPercent: e.target.value })} /></div>
        <div className="space-y-1"><Label>Inicio</Label><Input required type="datetime-local" value={form.startsAt} onChange={e => setForm({ ...form, startsAt: e.target.value })} /></div>
        <div className="space-y-1"><Label>Fin</Label><Input required type="datetime-local" value={form.endsAt} onChange={e => setForm({ ...form, endsAt: e.target.value })} /></div>
        <div className="space-y-1"><Label>Usos máximos globales (vacío = ilimitado)</Label><Input type="number" min="1" value={form.maxRedemptions} onChange={e => setForm({ ...form, maxRedemptions: e.target.value })} /></div>
        <div className="space-y-1"><Label>Usos por usuario</Label><Input required type="number" min="1" max="10" value={form.maxPerUser} onChange={e => setForm({ ...form, maxPerUser: e.target.value })} /></div>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.isActive} onChange={e => setForm({ ...form, isActive: e.target.checked })} /> Crear activa</label>
      <Button type="submit" disabled={busy}>{busy ? "Guardando..." : "Crear promoción"}</Button>
    </form>
    <section className="space-y-3"><h2 className="font-bold">Campañas registradas</h2>
      {items.map(item => <div key={item.id} className="bg-card border border-border rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div><p className="font-bold">{item.title} <span className="font-mono text-primary ml-2">{item.code}</span></p><p className="text-xs text-muted-foreground">+{Number(item.odds_boost_percent).toFixed(2)}% · {item.redemption_count} usos · {new Date(item.starts_at).toLocaleString("es-CU")} – {new Date(item.ends_at).toLocaleString("es-CU")}</p></div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => toggle(item)}>{item.is_active ? "Pausar" : "Activar"}</Button>
      </div>)}
      {!items.length && <p className="text-sm text-muted-foreground">No hay promociones registradas.</p>}
    </section>
  </div></AdminLayout>;
}
