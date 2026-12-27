import { useEffect, useState } from "react";
import { Link } from "wouter";
import { customFetch } from "@workspace/api-client-react";

type Controls = {
  dailyLossLimit: number | null; weeklyLossLimit: number | null; monthlyLossLimit: number | null;
  dailyDepositLimit: number | null; weeklyDepositLimit: number | null; monthlyDepositLimit: number | null;
  coolOffUntil: string | null; selfExcludedUntil: string | null; selfExclusionPermanent: boolean;
};
type FormValues = {
  dailyLossLimit: string; weeklyLossLimit: string; monthlyLossLimit: string;
  dailyDepositLimit: string; weeklyDepositLimit: string; monthlyDepositLimit: string;
  coolOffUntil: string; selfExcludedUntil: string; selfExclusionPermanent: boolean;
};
const emptyForm: FormValues = {
  dailyLossLimit: "", weeklyLossLimit: "", monthlyLossLimit: "",
  dailyDepositLimit: "", weeklyDepositLimit: "", monthlyDepositLimit: "",
  coolOffUntil: "", selfExcludedUntil: "", selfExclusionPermanent: false,
};
function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function toForm(data: Controls): FormValues {
  return {
    dailyLossLimit: data.dailyLossLimit?.toString() ?? "",
    weeklyLossLimit: data.weeklyLossLimit?.toString() ?? "",
    monthlyLossLimit: data.monthlyLossLimit?.toString() ?? "",
    dailyDepositLimit: data.dailyDepositLimit?.toString() ?? "",
    weeklyDepositLimit: data.weeklyDepositLimit?.toString() ?? "",
    monthlyDepositLimit: data.monthlyDepositLimit?.toString() ?? "",
    coolOffUntil: toLocalInput(data.coolOffUntil),
    selfExcludedUntil: toLocalInput(data.selfExcludedUntil),
    selfExclusionPermanent: data.selfExclusionPermanent,
  };
}
export default function ResponsibleGamingControlsPage() {
  const [form, setForm] = useState<FormValues>(emptyForm);
  const [savedDates, setSavedDates] = useState<{ coolOffUntil: string | null; selfExcludedUntil: string | null }>({ coolOffUntil: null, selfExcludedUntil: null });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    customFetch<Controls>("/api/responsible-gaming")
      .then(data => { if (active) { setForm(toForm(data)); setSavedDates({ coolOffUntil: data.coolOffUntil, selfExcludedUntil: data.selfExcludedUntil }); } })
      .catch(() => { if (active) setError("No se pudieron cargar tus controles."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  function update<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    setForm(current => ({ ...current, [key]: value }));
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true); setError(""); setMessage("");
    try {
      const payload = {
        dailyLossLimit: form.dailyLossLimit === "" ? null : Number(form.dailyLossLimit),
        weeklyLossLimit: form.weeklyLossLimit === "" ? null : Number(form.weeklyLossLimit),
        monthlyLossLimit: form.monthlyLossLimit === "" ? null : Number(form.monthlyLossLimit),
        dailyDepositLimit: form.dailyDepositLimit === "" ? null : Number(form.dailyDepositLimit),
        weeklyDepositLimit: form.weeklyDepositLimit === "" ? null : Number(form.weeklyDepositLimit),
        monthlyDepositLimit: form.monthlyDepositLimit === "" ? null : Number(form.monthlyDepositLimit),
        coolOffUntil: form.coolOffUntil ? (form.coolOffUntil === toLocalInput(savedDates.coolOffUntil) ? savedDates.coolOffUntil : new Date(form.coolOffUntil).toISOString()) : null,
        selfExcludedUntil: form.selfExcludedUntil ? (form.selfExcludedUntil === toLocalInput(savedDates.selfExcludedUntil) ? savedDates.selfExcludedUntil : new Date(form.selfExcludedUntil).toISOString()) : null,
        selfExclusionPermanent: form.selfExclusionPermanent,
      };
      const data = await customFetch<Controls>("/api/responsible-gaming", { method: "PATCH", body: JSON.stringify(payload) });
      setForm(toForm(data));
      setSavedDates({ coolOffUntil: data.coolOffUntil, selfExcludedUntil: data.selfExcludedUntil });
      setMessage("Tus controles se guardaron correctamente.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los controles.");
    } finally { setSaving(false); }
  }
  const fields = [
    ["dailyLossLimit", "Pérdida máxima diaria"],
    ["weeklyLossLimit", "Pérdida máxima semanal"],
    ["monthlyLossLimit", "Pérdida máxima mensual"],
    ["dailyDepositLimit", "Depósito máximo diario"],
    ["weeklyDepositLimit", "Depósito máximo semanal"],
    ["monthlyDepositLimit", "Depósito máximo mensual"],
  ] as const;
  if (loading) return <main className="mx-auto max-w-3xl p-6">Cargando controles...</main>;
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 md:p-8">
      <div className="space-y-2">
        <Link href="/responsible-gaming" className="text-sm text-primary hover:underline">← Información de juego responsable</Link>
        <h1 className="text-2xl font-bold">Mis controles de juego responsable</h1>
        <p className="text-sm text-muted-foreground">Configura límites antes de jugar. Las restricciones se aplican en el servidor y en PostgreSQL.</p>
      </div>
      {message && <div role="status" className="rounded-lg border border-green-600/30 bg-green-600/10 p-3 text-sm">{message}</div>}
      {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">{error}</div>}
      <form onSubmit={save} className="space-y-6">
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold">Límites de pérdidas y depósitos</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {fields.map(([key, label]) => (
              <label key={key} className="space-y-1 text-sm">
                <span>{label}</span>
                <input type="number" min="0.01" max="1000000000" step="0.01" value={form[key]}
                  onChange={event => update(key, event.target.value)} placeholder="Sin límite adicional"
                  className="w-full rounded-md border border-input bg-background px-3 py-2" />
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Las apuestas pendientes y perdidas cuentan como exposición máxima para el límite de pérdidas. Los depósitos pendientes y aprobados cuentan para el límite de depósitos. Deja un campo vacío para quitar ese límite.</p>
        </section>
        <section className="space-y-4 rounded-xl border border-border bg-card p-5">
          <h2 className="font-semibold">Pausas y autoexclusión</h2>
          <label className="block space-y-1 text-sm">
            <span>Pausa temporal hasta</span>
            <input type="datetime-local" value={form.coolOffUntil} onChange={event => update("coolOffUntil", event.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2" />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Autoexclusión hasta</span>
            <input type="datetime-local" value={form.selfExcludedUntil} onChange={event => update("selfExcludedUntil", event.target.value)} className="w-full rounded-md border border-input bg-background px-3 py-2" />
          </label>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" checked={form.selfExclusionPermanent} onChange={event => update("selfExclusionPermanent", event.target.checked)} className="mt-1" />
            <span><strong>Autoexclusión permanente</strong><span className="block text-muted-foreground">No se puede revertir desde la cuenta y bloquea apuestas y depósitos.</span></span>
          </label>
          <p className="text-xs text-muted-foreground">Una pausa o autoexclusión activa no se puede acortar ni cancelar desde tu cuenta.</p>
        </section>
        <button type="submit" disabled={saving} onClick={event => {
          if (form.selfExclusionPermanent && !window.confirm("La autoexclusión permanente no se puede revertir desde tu cuenta. ¿Confirmas?")) event.preventDefault();
        }} className="rounded-md bg-primary px-5 py-2.5 font-medium text-primary-foreground disabled:opacity-50">
          {saving ? "Guardando..." : "Guardar controles"}
        </button>
      </form>
    </main>
  );
}
