import Layout from "@/components/layout";
import { LEGAL_LAST_UPDATED } from "@/lib/legal";

export function LegalSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="space-y-2 text-sm text-muted-foreground leading-relaxed">{children}</div>
    </section>
  );
}

export default function LegalPage({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Layout>
      <div className="max-w-3xl mx-auto px-4 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-black">{title}</h1>
          <p className="text-xs text-muted-foreground mt-1">Última actualización: {LEGAL_LAST_UPDATED}</p>
        </div>
        {children}
      </div>
    </Layout>
  );
}
