import { useQuery } from "@tanstack/react-query";
import { useParams, Link } from "wouter";
import Layout from "@/components/layout";
import { customFetch } from "@workspace/api-client-react";

type SharedTicketData = { type: string; totalOdds: number; status: string; createdAt: string; expiresAt: string; selections: Array<{ event_name: string; market_name: string; odds_label: string; odds_value: string; status: string }> };
export default function SharedBetPage() {
  const { code = "" } = useParams<{ code: string }>();
  const query = useQuery({ queryKey: ["shared-bet", code], queryFn: () => customFetch<SharedTicketData>(`/api/bets/shared/${encodeURIComponent(code)}`), enabled: /^[A-F0-9]{16}$/i.test(code), retry: false });
  return <Layout><main className="max-w-2xl mx-auto px-4 py-8 space-y-5">
    <Link href="/" className="text-sm text-muted-foreground hover:text-foreground">← Volver a BetPro</Link>
    <h1 className="text-2xl font-black">Ticket compartido</h1>
    {query.isLoading && <p className="text-sm text-muted-foreground">Cargando ticket...</p>}
    {query.isError && <div className="rounded-lg border border-border p-5 text-sm">El código no existe, fue revocado o expiró.</div>}
    {query.data && <section className="rounded-xl border border-border bg-card p-4 space-y-4">
      <div className="flex justify-between gap-3"><span className="text-sm text-muted-foreground">{query.data.type === "combined" ? "Combinada" : "Simple"}</span><strong>{query.data.totalOdds.toFixed(2)}x</strong></div>
      {query.data.selections.map((s,i)=><article key={i} className="rounded-lg bg-muted/40 p-3"><p className="font-semibold text-sm">{s.event_name}</p><p className="text-xs text-muted-foreground mt-1">{s.market_name} · {s.odds_label}</p><p className="text-sm font-bold text-primary mt-1">{Number(s.odds_value).toFixed(2)}x</p></article>)}
      <p className="text-xs text-muted-foreground">Código de solo lectura. No muestra identidad, saldo ni datos financieros del titular. Válido hasta {new Date(query.data.expiresAt).toLocaleString("es-CU")}.</p>
    </section>}
  </main></Layout>;
}
