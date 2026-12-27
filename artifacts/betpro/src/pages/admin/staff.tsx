import { useEffect, useState, type FormEvent } from "react";
import { customFetch } from "@workspace/api-client-react";
import AdminLayout from "./layout";

type Staff = { userId: number; name: string; username: string; email: string; status: "active" | "blocked"; roleKey: string; roleName: string; assignedAt: string };
type AdminRole = { id: number; key: string; name: string; isSystem: boolean; permissions: string[] };
type Permission = { key: string; description: string };

const EMPTY_FORM = { name: "", username: "", email: "", phone: "", password: "", roleKey: "finance_admin", acceptTerms: false };

export default function AdminStaffPage() {
  const [staff, setStaff] = useState<Staff[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [roleName, setRoleName] = useState("");
  const [roleKey, setRoleKey] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [roleDrafts, setRoleDrafts] = useState<Record<number, string[]>>({});
  const [withdrawalThreshold, setWithdrawalThreshold] = useState("0");
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [staffResult, roleResult, permissionResult, thresholdResult] = await Promise.all([
        customFetch<{ data: Staff[] }>("/api/admin/staff"),
        customFetch<{ data: AdminRole[] }>("/api/admin/staff/roles"),
        customFetch<{ data: Permission[] }>("/api/admin/staff/permissions"),
        customFetch<{ secondApprovalThreshold: number }>("/api/admin/withdrawal-approval-settings"),
      ]);
      setStaff(staffResult.data);
      setRoles(roleResult.data);
      setPermissions(permissionResult.data.filter(p => p.key !== "admins.manage"));
      setRoleDrafts(Object.fromEntries(roleResult.data.filter(r => !r.isSystem).map(r => [r.id, r.permissions])) as Record<number, string[]>);
      setWithdrawalThreshold(String(thresholdResult.secondApprovalThreshold));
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



  async function saveWithdrawalThreshold(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      const threshold = Number(withdrawalThreshold);
      await customFetch("/api/admin/withdrawal-approval-settings", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secondApprovalThreshold: threshold }),
      });
      setMessage("Umbral de segunda aprobación actualizado.");
    } catch (err) { setError((err as Error).message || "No se pudo actualizar el umbral"); }
    finally { setSaving(false); }
  }

  async function createRole(event: FormEvent) {
    event.preventDefault(); setSaving(true); setError(""); setMessage("");
    try {
      await customFetch("/api/admin/staff/roles", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: roleKey, name: roleName, permissions: selectedPermissions }) });
      setRoleKey(""); setRoleName(""); setSelectedPermissions([]); setMessage("Rol personalizado creado."); await load();
    } catch (err) { setError((err as Error).message || "No se pudo crear el rol"); } finally { setSaving(false); }
  }
  async function saveRolePermissions(roleId: number) {
    setSaving(true); setError(""); setMessage("");
    try {
      await customFetch(`/api/admin/staff/roles/${roleId}/permissions`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ permissions: roleDrafts[roleId] ?? [] }) });
      setMessage("Permisos del rol actualizados."); await load();
    } catch (err) { setError((err as Error).message || "No se pudieron guardar los permisos"); } finally { setSaving(false); }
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
          <h2 className="font-bold">Control de retiros de importe alto</h2>
          <p className="mt-1 text-xs text-muted-foreground">Los retiros iguales o superiores al umbral necesitan dos aprobaciones de administradores distintos. Un valor de cero desactiva la segunda aprobación automática.</p>
          <form onSubmit={saveWithdrawalThreshold} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">Umbral en CUP
              <input type="number" min="0" max="1000000000" step="0.01" required className="w-48 rounded-md border border-border bg-background p-2 text-sm text-foreground" value={withdrawalThreshold} onChange={e => setWithdrawalThreshold(e.target.value)} />
            </label>
            <button disabled={saving} className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">Guardar umbral</button>
          </form>
        </section>

        <section className="rounded-xl border border-border bg-card p-4 space-y-4">
          <div><h2 className="font-bold">Roles y permisos</h2><p className="text-xs text-muted-foreground mt-1">Los roles de sistema están protegidos. Crea roles propios con permisos explícitos.</p></div>
          <form onSubmit={createRole} className="space-y-3 rounded-lg border border-border p-3">
            <h3 className="text-sm font-semibold">Crear rol personalizado</h3>
            <div className="grid sm:grid-cols-2 gap-2">
              <input required pattern="[a-z][a-z0-9_]{2,39}" className="rounded-md border border-border bg-background p-2 text-sm" placeholder="clave_del_rol" value={roleKey} onChange={e => setRoleKey(e.target.value)} />
              <input required minLength={3} maxLength={80} className="rounded-md border border-border bg-background p-2 text-sm" placeholder="Nombre del rol" value={roleName} onChange={e => setRoleName(e.target.value)} />
            </div>
            <div className="grid sm:grid-cols-2 gap-2">
              {permissions.map(permission => <label key={permission.key} className="flex items-start gap-2 text-xs"><input type="checkbox" checked={selectedPermissions.includes(permission.key)} onChange={e => setSelectedPermissions(current => e.target.checked ? [...current, permission.key] : current.filter(p => p !== permission.key))} /><span><span className="font-medium">{permission.key}</span><span className="block text-muted-foreground">{permission.description}</span></span></label>)}
            </div>
            <button disabled={saving || selectedPermissions.length === 0} className="rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">Crear rol</button>
          </form>
          <div className="grid gap-3 sm:grid-cols-2">
            {roles.map(role => <article key={role.id} className="rounded-lg border border-border p-3">
              <div className="font-semibold">{role.name}</div>
              {role.isSystem ? <><div className="mt-2 flex flex-wrap gap-1">{role.permissions.map(permission => <span key={permission} className="rounded bg-muted px-2 py-1 text-[10px]">{permission}</span>)}</div><p className="mt-2 text-[10px] text-muted-foreground">Rol de sistema protegido.</p></> : <>
                <div className="mt-3 space-y-2">{permissions.map(permission => <label key={permission.key} className="flex items-start gap-2 text-xs"><input type="checkbox" checked={(roleDrafts[role.id] ?? role.permissions).includes(permission.key)} onChange={e => setRoleDrafts(current => { const existing = current[role.id] ?? role.permissions; return { ...current, [role.id]: e.target.checked ? [...existing, permission.key] : existing.filter(p => p !== permission.key) }; })} /><span>{permission.key}</span></label>)}</div>
                <button disabled={saving} onClick={() => void saveRolePermissions(role.id)} className="mt-3 rounded-md border border-border px-3 py-1.5 text-xs disabled:opacity-50">Guardar permisos</button>
              </>}
            </article>)}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
