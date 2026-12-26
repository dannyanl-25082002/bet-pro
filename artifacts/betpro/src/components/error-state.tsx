import { Button } from "@/components/ui/button";

/** Aviso de error con botón para reintentar. Se usa cuando una consulta falla y no hay datos que mostrar. */
export default function ErrorState({ message = "No se pudo cargar la información.", onRetry }: { message?: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-border bg-card p-8 text-center space-y-3" role="alert">
      <p className="text-sm text-muted-foreground">{message}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Reintentar</Button>}
    </div>
  );
}
