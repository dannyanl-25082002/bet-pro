import { useGetReportSummary, useGetReportFinances } from "@workspace/api-client-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import AdminLayout from "./layout";

export default function AdminReports() {
  const { data: summary, isLoading: loadingSummary } = useGetReportSummary();
  const { data: finances, isLoading: loadingFinances } = useGetReportFinances();

  const s = summary as any;
  const f = finances as any;
  const dailyRevenue = f?.daily ?? [];
  const isLoading = loadingSummary || loadingFinances;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <h1 className="text-2xl font-black">Reportes</h1>

        {s && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "Ingresos totales", value: `$${Number(s.totalRevenue ?? 0).toFixed(2)}`, color: "text-primary" },
              { label: "Total apostado", value: `$${Number(s.totalBetAmount ?? 0).toFixed(2)}`, color: "text-foreground" },
              { label: "Total pagado", value: `$${Number(s.totalPaidOut ?? 0).toFixed(2)}`, color: "text-destructive" },
              { label: "Usuarios activos", value: s.activeUsers ?? 0, color: "text-blue-400" },
            ].map(kpi => (
              <div key={kpi.label} className="bg-card border border-border rounded-xl p-4 text-center">
                <p className={`text-2xl font-black ${kpi.color}`}>{kpi.value}</p>
                <p className="text-xs text-muted-foreground mt-1">{kpi.label}</p>
              </div>
            ))}
          </div>
        )}

        {dailyRevenue.length > 0 && (
          <div className="bg-card border border-border rounded-xl p-4">
            <h2 className="text-sm font-semibold mb-4">Ingresos diarios</h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={dailyRevenue}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px", fontSize: 12 }} />
                <Bar dataKey="revenue" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {s?.sportBreakdown && s.sportBreakdown.length > 0 && (
          <div className="bg-card border border-border rounded-xl p-4">
            <h2 className="text-sm font-semibold mb-4">Apuestas por deporte</h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={s.sportBreakdown} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis type="number" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <YAxis dataKey="sport" type="category" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} width={80} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px", fontSize: 12 }} />
                <Bar dataKey="count" fill="hsl(var(--primary))" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {isLoading && <div className="space-y-4">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="bg-card border border-border rounded-xl h-48 animate-pulse" />)}</div>}

        {!isLoading && !s && !f && (
          <div className="text-center py-16 text-muted-foreground">
            <p className="text-4xl mb-3">📊</p>
            <p>No hay datos de reportes aun</p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
