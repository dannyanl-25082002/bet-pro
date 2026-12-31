import { useGetReportSummary, useGetReportFinances } from "@workspace/api-client-react";
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts";
import AdminLayout from "./layout";

const money = (value: unknown) => `$${Number(value ?? 0).toFixed(2)}`;

export default function AdminReports() {
  const { data: summary, isLoading: loadingSummary } = useGetReportSummary();
  const { data: finances, isLoading: loadingFinances } = useGetReportFinances();

  const s = summary as any;
  const financeRows = Array.isArray(finances) ? finances as any[] : [];
  const isLoading = loadingSummary || loadingFinances;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-black">Reportes</h1>
          <p className="text-sm text-muted-foreground">Resumen de apuestas, pagos, Cash Out y movimientos de la plataforma.</p>
        </div>

        {s && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "Apuestas", value: s.totalBets ?? 0, color: "text-foreground" },
              { label: "Total apostado", value: money(s.totalBetAmount), color: "text-foreground" },
              { label: "Premios pagados", value: money(s.totalWonPaid), color: "text-primary" },
              { label: "Cash Out pagado", value: money(s.totalCashoutAmount), color: "text-blue-400" },
              { label: "Depósitos aprobados", value: money(s.totalDeposits), color: "text-primary" },
              { label: "Retiros completados", value: money(s.totalWithdrawals), color: "text-foreground" },
              { label: "Resultado de apuestas", value: money(s.platformProfit), color: Number(s.platformProfit ?? 0) >= 0 ? "text-primary" : "text-destructive" },
              { label: "Usuarios nuevos", value: s.newUsers ?? 0, color: "text-foreground" },
            ].map(kpi => (
              <div key={kpi.label} className="bg-card border border-border rounded-xl p-4 text-center">
                <p className={`text-xl sm:text-2xl font-black ${kpi.color}`}>{kpi.value}</p>
                <p className="text-xs text-muted-foreground mt-1">{kpi.label}</p>
              </div>
            ))}
          </div>
        )}

        {financeRows.length > 0 && (
          <div className="bg-card border border-border rounded-xl p-4">
            <h2 className="text-sm font-semibold mb-4">Actividad financiera por periodo</h2>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={financeRows}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} />
                <Tooltip formatter={(value: unknown) => money(value)} contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "8px", fontSize: 12 }} />
                <Legend />
                <Bar dataKey="deposits" name="Depósitos" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="withdrawals" name="Retiros" fill="hsl(var(--muted-foreground))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="bets" name="Apuestas" fill="hsl(var(--chart-2))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="wonPayouts" name="Premios" fill="hsl(var(--chart-3))" radius={[3, 3, 0, 0]} />
                <Bar dataKey="cashouts" name="Cash Out" fill="hsl(var(--chart-4))" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}

        {isLoading && <div className="space-y-4"><div className="bg-card border border-border rounded-xl h-32 animate-pulse" /><div className="bg-card border border-border rounded-xl h-64 animate-pulse" /></div>}

        {!isLoading && !s && financeRows.length === 0 && (
          <div className="text-center py-16 text-muted-foreground">
            <p>No hay datos de reportes aún.</p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
