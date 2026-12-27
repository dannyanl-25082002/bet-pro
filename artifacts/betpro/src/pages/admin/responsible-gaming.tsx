import { useEffect, useState } from "react";
import { customFetch } from "@workspace/api-client-react";
import AdminLayout from "./layout";
type Control = {
  userId: number; username: string; email: string;
  coolOffUntil: string | null; selfExcludedUntil: string | null;
  selfExclusionPermanent: boolean; updatedAt: string;
  dailyLossLimit: string | null; weeklyLossLimit: string | null; monthlyLossLimit: string | null;
  dailyDepositLimit: string | null; weeklyDepositLimit: string | null; monthlyDepositLimit: string | null;
};
export default function AdminResponsibleGamingPage() {
  const [rows, setRows] = useState<Control[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  async function load() {
    setLoading(true); setError("");
    try {
      const result = await customFetch<{data: Control[]}>("/api/responsible-gaming/admin/overview");
      setRows(result.data);
    } catch (err) { setError(err instanceof Error ? err.message : "No se pudo cargar el resumen."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);
  return <AdminLayout><div className="space-y-5">
    <div><h1 className="text-2xl font-bold">Juego responsable</h1><p className="text-sm text-muted-foreground">Cuentas con autoexclusión o pausa activas. No levantes restricciones a petición informal ni sin seguir el procedimiento legal aplicable.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p>Cargando...</p> : rows.length === 0 ? <p className="rounded-lg border border-border p-5">No hay restricciones activas registradas.</p> :
      <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full text-sm">
        <thead><tr className="border-b border-border text-left"><th className="p-3">Cuenta</th><th className="p-3">Restricción</th><th className="p-3">Hasta</th><th className="p-3">Actualizado</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.userId} className="border-b border-border last:border-0">
          <td className="p-3"><strong>{row.username}</strong><div className="text-xs text-muted-foreground">{row.email}</div></td>
          <td className="p-3">{row.selfExclusionPermanent ? "Autoexclusión permanente" : row.selfExcludedUntil ? "Autoexclusión temporal" : "Pausa temporal"}</td>
          <td className="p-3">{row.selfExclusionPermanent ? "Permanente" : new Date(row.selfExcludedUntil ?? row.coolOffUntil ?? "").toLocaleString()}</td>
          <td className="p-3">{new Date(row.updatedAt).toLocaleString()}</td>
        </tr>)}</tbody>
      </table></div>}
    <button onClick={() => void load()} className="rounded border border-border px-3 py-2 text-sm">Actualizar</button>
  </div></AdminLayout>;
}
