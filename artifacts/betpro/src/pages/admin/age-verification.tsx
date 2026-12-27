import { useEffect, useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import AdminLayout from "./layout";
type Review = { id: number; username: string; email: string; createdAt: string };
export default function AdminAgeVerificationPage() {
  const [rows, setRows] = useState<Review[]>([]);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  async function load() {
    setLoading(true);
    try {
      const result = await customFetch<{data: Review[]}>("/api/responsible-gaming/admin/age-verification/pending");
      setRows(result.data);
    } catch { setError("No se pudo cargar la lista."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  async function verify(id: number, verified: boolean) {
    if (reason.trim().length < 10) { setError("Escribe un motivo de al menos 10 caracteres."); return; }
    try {
      await customFetch("/api/responsible-gaming/admin/users/" + id + "/age-verification", {
        method: "POST", body: JSON.stringify({verified, reason: reason.trim()})
      });
      setReason("");
      setRows(current => current.filter(row => row.id !== id));
      setError("");
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo guardar la revisión."); }
  }
  return <AdminLayout><div className="space-y-5">
    <div><h1 className="text-2xl font-bold">Verificación de edad</h1><p className="text-sm text-muted-foreground">Confirma la mayoría de edad solo después de revisar evidencia mediante el proceso KYC aplicable. La aceptación de términos no es verificación documental.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p>Cargando...</p> : rows.length === 0 ? <p className="rounded-lg border border-border p-5">No hay verificaciones pendientes.</p> : rows.map(row =>
      <section key={row.id} className="space-y-3 rounded-lg border border-border p-4">
        <div><strong>{row.username} · #{row.id}</strong><p className="text-sm text-muted-foreground">{row.email}</p><p className="text-xs text-muted-foreground">Registro: {new Date(row.createdAt).toLocaleString()}</p></div>
        <label className="block space-y-1 text-sm">Motivo de revisión<textarea value={reason} onChange={event => setReason(event.target.value)} maxLength={500} rows={2} className="w-full rounded border border-input bg-background p-2" /></label>
        <div className="flex gap-2"><button onClick={() => void verify(row.id, true)} className="rounded bg-primary px-3 py-2 text-sm text-primary-foreground">Verificar mayoría de edad</button><button onClick={() => void verify(row.id, false)} className="rounded border border-border px-3 py-2 text-sm">Rechazar</button></div>
      </section>
    )}
    <button onClick={() => void load()} className="rounded border border-border px-3 py-2 text-sm">Actualizar</button>
  </div></AdminLayout>;
}
