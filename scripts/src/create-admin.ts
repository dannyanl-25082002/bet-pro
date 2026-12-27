// Administrative accounts must be created through the authenticated superadmin staff API.
// The first superadministrator must use POST /api/admin/bootstrap/super-admin.
// This legacy CLI used to promote arbitrary users and overwrite passwords, bypassing RBAC.
console.error("create-admin está deshabilitado. Inicializa el primer superadministrador mediante POST /api/admin/bootstrap/super-admin y crea el resto desde la gestión protegida de personal.");
process.exit(1);
