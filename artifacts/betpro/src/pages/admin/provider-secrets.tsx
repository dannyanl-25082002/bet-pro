import { useState } from "react";
import type { FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { customFetch } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import AdminLayout from "./layout";

type Provider = {
  id: number;
  code: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  supportsLive: boolean;
  minPollIntervalSeconds: number;
  commercialStatus: "unverified" | "approved" | "restricted" | "rejected";
  termsUrl: string | null;
  attributionText: string | null;
  attributionUrl: string | null;
  credentialConfigured: boolean;
  credentialUpdatedAt: string | null;
  lastRun: { status: string; startedAt: string; finishedAt: string | null; message: string | null } | null;
};

const endpoint = "/api/providers/admin";
const statusNames: Record<Provider["commercialStatus"], string> = {
  unverified: "Pendiente de revisión",
  approved: "Uso comercial aprobado",
  restricted: "Uso restringido",
  rejected: "No autorizado",
};

export default function AdminProviderSecrets() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [secrets, setSecrets] = useState<Record<number, string>>({});
  const [headerNames, setHeaderNames] = useState<Record<number, string>>({});
  const [prefixes, setPrefixes] = useState<Record<number, string>>({});
  const [newProvider, setNewProvider] = useState({
    code: "", name: "", baseUrl: "", minPollIntervalSeconds: "60",
    commercialStatus: "unverified", termsUrl: "", attributionText: "", attributionUrl: "",
  });

  const providers = useQuery({
    queryKey: ["superadmin-provider-secrets"],
    queryFn: () => customFetch<{ data: Provider[] }>(endpoint),
    retry: false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["superadmin-provider-secrets"] });

  const createProvider = useMutation({
    mutationFn: (body: typeof newProvider) => customFetch(endpoint, {
      method: "POST",
      body: JSON.stringify({ ...body, minPollIntervalSeconds: Number(body.minPollIntervalSeconds) }),
    }),
    onSuccess: () => {
      setNewProvider({ code: "", name: "", baseUrl: "", minPollIntervalSeconds: "60", commercialStatus: "unverified", termsUrl: "", attributionText: "", attributionUrl: "" });
      refresh();
      toast({ title: "Proveedor registrado", description: "Permanece desactivado hasta completar la revisión y conectar un adaptador." });
    },
    onError: (error: any) => toast({ title: "No se pudo registrar", description: error?.data?.error ?? "Revisa los datos.", variant: "destructive" }),
  });

  const saveCredential = useMutation({
    mutationFn: ({ id, secret }: { id: number; secret: string }) => customFetch(`${endpoint}/${id}/credential`, {
      method: "PUT",
      body: JSON.stringify({
        secret,
        authHeaderName: headerNames[id] || "Authorization",
        authPrefix: prefixes[id] === undefined ? "Bearer " : prefixes[id],
      }),
    }),
    onSuccess: (_result, variables) => {
      setSecrets(current => ({ ...current, [variables.id]: "" }));
      refresh();
      toast({ title: "Credencial cifrada y guardada" });
    },
    onError: (error: any) => toast({ title: "No se pudo guardar", description: error?.data?.error ?? "Comprueba la clave maestra del servidor.", variant: "destructive" }),
  });

  const deleteCredential = useMutation({
    mutationFn: (id: number) => customFetch(`${endpoint}/${id}/credential`, { method: "DELETE" }),
    onSuccess: () => { refresh(); toast({ title: "Credencial eliminada" }); },
    onError: (error: any) => toast({ title: "No se pudo eliminar", description: error?.data?.error ?? "Inténtalo de nuevo.", variant: "destructive" }),
  });

  const handleCreate = (event: FormEvent) => {
    event.preventDefault();
    createProvider.mutate(newProvider);
  };

  const rows = providers.data?.data ?? [];

  return (
    <AdminLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <header>
          <h1 className="text-2xl font-black">Credenciales de proveedores</h1>
          <p className="mt-1 text-sm text-muted-foreground">Área exclusiva del Superadmin. Las claves se cifran en el servidor y nunca vuelven a mostrarse completas.</p>
        </header>

        <section className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-3">
          <div>
            <h2 className="font-bold">Registrar proveedor</h2>
            <p className="text-xs text-muted-foreground">La fuente se crea desactivada. El registro no activa sincronización ni importa cuotas.</p>
          </div>
          <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-2">
            <Input placeholder="Código único (ej. sportscore)" value={newProvider.code} onChange={e => setNewProvider(v => ({ ...v, code: e.target.value }))} required />
            <Input placeholder="Nombre del proveedor" value={newProvider.name} onChange={e => setNewProvider(v => ({ ...v, name: e.target.value }))} required />
            <Input className="sm:col-span-2" type="url" placeholder="URL base HTTPS" value={newProvider.baseUrl} onChange={e => setNewProvider(v => ({ ...v, baseUrl: e.target.value }))} required />
            <Input type="number" min="15" max="86400" placeholder="Intervalo mínimo en segundos" value={newProvider.minPollIntervalSeconds} onChange={e => setNewProvider(v => ({ ...v, minPollIntervalSeconds: e.target.value }))} required />
            <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={newProvider.commercialStatus} onChange={e => setNewProvider(v => ({ ...v, commercialStatus: e.target.value }))}>
              <option value="unverified">Pendiente de revisión</option>
              <option value="approved">Uso comercial aprobado</option>
              <option value="restricted">Uso restringido</option>
              <option value="rejected">No autorizado</option>
            </select>
            <Input className="sm:col-span-2" type="url" placeholder="URL HTTPS de términos de uso" value={newProvider.termsUrl} onChange={e => setNewProvider(v => ({ ...v, termsUrl: e.target.value }))} />
            <Input placeholder="Texto de atribución (opcional)" value={newProvider.attributionText} onChange={e => setNewProvider(v => ({ ...v, attributionText: e.target.value }))} />
            <Input type="url" placeholder="URL de atribución (opcional)" value={newProvider.attributionUrl} onChange={e => setNewProvider(v => ({ ...v, attributionUrl: e.target.value }))} />
            <div className="sm:col-span-2">
              <Button type="submit" disabled={createProvider.isPending}>{createProvider.isPending ? "Guardando..." : "Registrar proveedor"}</Button>
            </div>
          </form>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-bold">Proveedores registrados</h2>
            <Button variant="outline" size="sm" onClick={() => providers.refetch()}>Actualizar</Button>
          </div>
          {providers.isLoading ? <p className="text-sm text-muted-foreground">Cargando...</p> : null}
          {providers.isError ? <p className="rounded-lg border border-destructive/40 p-3 text-sm text-destructive">No se pudo cargar esta sección. Comprueba tu rol Superadmin y que tengas 2FA activado.</p> : null}
          {!providers.isLoading && !providers.isError && rows.length === 0 ? <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">No hay proveedores registrados.</p> : null}
          {rows.map(provider => (
            <article key={provider.id} className="rounded-xl border border-border bg-card p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold">{provider.name}</h3>
                  <p className="font-mono text-xs text-muted-foreground">{provider.code} · {provider.baseUrl}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{statusNames[provider.commercialStatus]} · mínimo {provider.minPollIntervalSeconds}s · {provider.supportsLive ? "directo disponible" : "directo no verificado"}</p>
                </div>
                <span className={provider.credentialConfigured ? "rounded-full bg-primary/10 px-2 py-1 text-xs text-primary" : "rounded-full bg-muted px-2 py-1 text-xs text-muted-foreground"}>
                  {provider.credentialConfigured ? "Credencial guardada" : "Sin credencial"}
                </span>
              </div>
              {provider.termsUrl ? <a className="text-xs text-primary underline break-all" href={provider.termsUrl} target="_blank" rel="noreferrer">Términos del proveedor</a> : <p className="text-xs text-muted-foreground">Falta registrar la URL de términos de uso.</p>}
              <div className="grid gap-2 sm:grid-cols-2">
                <Input type="password" autoComplete="new-password" placeholder={provider.credentialConfigured ? "Nueva clave (reemplaza la actual)" : "API key / token"} value={secrets[provider.id] ?? ""} onChange={e => setSecrets(v => ({ ...v, [provider.id]: e.target.value }))} />
                <Input placeholder="Header de autenticación" value={headerNames[provider.id] ?? "Authorization"} onChange={e => setHeaderNames(v => ({ ...v, [provider.id]: e.target.value }))} />
                <Input className="sm:col-span-2" placeholder="Prefijo (ej. Bearer ; vacío si no usa)" value={prefixes[provider.id] ?? "Bearer "} onChange={e => setPrefixes(v => ({ ...v, [provider.id]: e.target.value }))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={saveCredential.isPending || (secrets[provider.id] ?? "").length < 8} onClick={() => saveCredential.mutate({ id: provider.id, secret: secrets[provider.id] })}>Guardar credencial</Button>
                {provider.credentialConfigured && <Button size="sm" variant="outline" disabled={deleteCredential.isPending} onClick={() => {
                  if (window.confirm("¿Eliminar la credencial cifrada de este proveedor?")) deleteCredential.mutate(provider.id);
                }}>Eliminar credencial</Button>}
              </div>
              <p className="text-xs text-muted-foreground">La clave no se puede recuperar desde la interfaz. Para cambiarla, introduce una nueva. No se enviará a otros administradores.</p>
            </article>
          ))}
        </section>

        <aside className="rounded-xl border border-border p-4 text-sm text-muted-foreground space-y-1">
          <p className="font-semibold text-foreground">Protecciones activas</p>
          <p>• Cifrado AES-256-GCM con nonce aleatorio y autenticación asociada al proveedor.</p>
          <p>• La clave maestra vive en Render como SPORTS_PROVIDER_ENCRYPTION_KEY.</p>
          <p>• Las credenciales no aparecen en respuestas, logs ni auditoría.</p>
          <p>• Registrar una clave no activa un proveedor ni inicia llamadas externas.</p>
        </aside>
      </div>
    </AdminLayout>
  );
}
