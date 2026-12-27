import { useEffect, useState } from "react";
import { customFetch } from "@workspace/api-client-react";

type Promotion = { id: number; code: string; title: string; description: string; oddsBoostPercent: number; endsAt: string };

export default function PromotionsBanner() {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  useEffect(() => { void customFetch<Promotion[]>("/api/promotions/active").then(setPromotions).catch(() => setPromotions([])); }, []);
  if (!promotions.length) return null;
  return (
    <section className="rounded-lg border border-primary/30 bg-card p-4 space-y-2">
      <h2 className="font-bold">Promociones activas</h2>
      {promotions.map(promo => (
        <div key={promo.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <div><p className="font-semibold text-sm">{promo.title} · +{Number(promo.oddsBoostPercent).toFixed(0)}% de ganancia potencial</p><p className="text-xs text-muted-foreground">{promo.description}</p></div>
          <div className="text-right"><p className="font-mono font-bold">{promo.code}</p><p className="text-xs text-muted-foreground">Hasta {new Date(promo.endsAt).toLocaleDateString("es-CU")}</p></div>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Introduce el código en tu boleto antes de confirmar la apuesta. Cada código tiene límites y vigencia.</p>
    </section>
  );
}
