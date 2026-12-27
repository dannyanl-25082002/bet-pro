import { useEffect, useState, type FormEvent } from "react";
import { customFetch } from "@workspace/api-client-react";
import AdminLayout from "./layout";

type Staff = { userId: number; name: string; username: string; email: string; status: "active" | "blocked"; roleKey: string; roleName: string; assignedAt: string };
type AdminRole = { id: number; key: string; name: string; isSystem: boolean; permissions: string[] };

const EMPTY_FORM = { name: "", username: "", email: "", phone: "", password: "", roleKey: "finance_admin", acceptTerms: false };

export default function AdminStaffPage() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [staffResult, roleResult] = await Promise.all([
        customFetch<{ data: Staff[] }>("/api/admin/staff"),
        customFetch<{ data: AdminRole[] }>("/api/admin/staff/roles"),
      ]);
      setStaff(staffResult.data);
      setRoles(roleResult.data);
    } catch (err) {
      setError((err as Error).message || "No se pudo cargar el personal. Esta sección requiere permisos de superadministrador y MFA.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  async function createStaff(event: FormEvent) {
    event.preventDefault();
    setSaving(true); setError(""); setMessage("");
    try {
      await customFetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      setForm(EMPTY_FORM);
      setMessage("Administrador creado y auditado.");
      await load();
    } catch (err) {
      setError((err as Error).message || "No se pudo crear el administrador");
    } finally { setSaving(false); }
  }

  async function changeRole(userId: number, roleKey: string) {
    setError(""); setMessage("");
    try {
      await customFetch(`/api/admin/staff/${userId}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleKey }),
      });
      setMessage("Rol actualizado.");
      await load();
    } catch (err) { setError((err as Error).message || "No se pudo cambiar el rol"); }
  }

  async function blockStaff(userId: number) {
    if (!window.confirm("¿Bloquear esta cuenta administrativa y revocar sus sesiones?")) return;
    setError(""); setMessage("");
    try {
      await customFetch(`/api/admin/staff/${userId}/block`, { method: "POST" });
      setMessage("Cuenta bloqueada y sesiones revocadas.");
      await load();
    } catch (err) { setError((err as Error).message || "No se pudo bloquear la cuenta"); }
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-black">Administración de personal</h1>
          <p className="text-sm text-muted-foreground mt-1">Crea administradores, asigna roles y controla sus accesos.</p>
        </header>

        {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
        {message && <div role="status" className="rounded-lg border border-primary/30 bg-primary/10 p-3 text-sm">{message}</div>}

        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-bold mb-3">Crear administrador</h2>
          <form onSubmit={createStaff} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input required minLength={2} maxLength={80} className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Nombre completo" value={form.name} onChange={e => setForm(v => ({ ...v, name: e.target.value }))} />
            <input required minLength={3} maxLength={30} className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Nombre de usuario" value={form.username} onChange={e => setForm(v => ({ ...v, username: e.target.value }))} />
            <input required type="email" className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Correo electrónico" value={form.email} onChange={e => setForm(v => ({ ...v, email: e.target.value }))} />
            <input required className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Teléfono" value={form.phone} onChange={e => setForm(v => ({ ...v, phone: e.target.value }))} />
            <input required type="password" minLength={8} className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Contraseña temporal" value={form.password} onChange={e => setForm(v => ({ ...v, password: e.target.value }))} />
            <select className="rounded-md border border-border bg-background p-2 text-sm" value={form.roleKey} onChange={e => setForm(v => ({ ...v, roleKey: e.target.value }))}>
              {roles.map(role => <option key={role.id} value={role.key}>{role.name}</option>)}
            </select>
            <label className="sm:col-span-2 flex items-start gap-2 text-xs text-muted-foreground">
              <input type="checkbox" required checked={form.acceptTerms} onChange={e => setForm(v => ({ ...v, acceptTerms: e.target.checked }))} />
              Confirmo que la persona administradora ha aceptado los términos y las políticas aplicables.
            </label>
            <button disabled={saving} className="sm:col-span-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
              {saving ? "Creando..." : "Crear administrador"}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-bold">Personal existente</h2>
            <button onClick={() => void load()} className="text-xs text-primary">Actualizar</button>
          </div>
          {loading ? <p className="text-sm text-muted-foreground">Cargando...</p> : staff.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay administradores asignados todavía.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">Administrador</th><th className="py-2 pr-3">Rol</th><th className="py-2 pr-3">Estado</th><th className="py-2">Acciones</th>
                </tr></thead>
                <tbody>
                  {staff.map(person => (
                    <tr key={person.userId} className="border-b border-border/60">
                      <td className="py-3 pr-3"><div className="font-medium">{person.name}</div><div className="text-xs text-muted-foreground">{person.email} · @{person.username}</div></td>
                      <td className="py-3 pr-3">
                        <select disabled={person.status !== "active" || person.roleKey === "super_admin"} className="rounded border border-border bg-background p-1 text-xs" value={person.roleKey} onChange={e => void changeRole(person.userId, e.target.value)}>
                          {roles.map(role => <option key={role.id} value={role.key}>{role.name}</option>)}
                        </select>
                      </td>
                      <td className="py-3 pr-3">{person.status === "active" ? "Activo" : "Bloqueado"}</td>
                      <td className="py-3">{person.status === "active" && <button onClick={() => void blockStaff(person.userId)} className="text-xs text-destructive">Bloquear</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="font-bold mb-3">Roles y permisos</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {roles.map(role => (
              <article key={role.id} className="rounded-lg border border-border p-3">
                <div className="font-semibold">{role.name}</div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {role.permissions.map(permission => <span key={permission} className="rounded bg-muted px-2 py-1 text-[10px]">{permission}</span>)}
                </div>
                {role.isSystem && <p className="mt-2 text-[10px] text-muted-foreground">Rol de sistema protegido.</p>}
              </article>
            ))}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
