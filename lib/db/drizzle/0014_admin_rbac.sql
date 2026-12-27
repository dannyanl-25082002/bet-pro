-- Phase 12: single-instance administrative RBAC. No user or financial demo data is inserted.
CREATE TABLE admin_roles (
  id serial PRIMARY KEY,
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE admin_permissions (
  id serial PRIMARY KEY,
  key text NOT NULL UNIQUE,
  description text NOT NULL
);
CREATE TABLE admin_user_roles (
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_id integer NOT NULL REFERENCES admin_roles(id) ON DELETE RESTRICT,
  assigned_by integer REFERENCES users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, role_id)
);
CREATE INDEX admin_user_roles_role_id_idx ON admin_user_roles(role_id);
CREATE TABLE admin_role_permissions (
  role_id integer NOT NULL REFERENCES admin_roles(id) ON DELETE CASCADE,
  permission_id integer NOT NULL REFERENCES admin_permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX admin_role_permissions_permission_id_idx ON admin_role_permissions(permission_id);

INSERT INTO admin_roles (key, name) VALUES
 ('super_admin', 'Superadministrador'),
 ('general_admin', 'Administrador general'),
 ('finance_admin', 'Administrador financiero'),
 ('event_admin', 'Administrador de eventos'),
 ('support_admin', 'Soporte');

INSERT INTO admin_permissions (key, description) VALUES
 ('dashboard.view', 'Consultar el panel administrativo'),
 ('users.read', 'Consultar usuarios'),
 ('users.manage', 'Gestionar usuarios no administrativos'),
 ('events.manage', 'Gestionar deportes, eventos, mercados y cuotas'),
 ('bets.read', 'Consultar apuestas'),
 ('bets.settle', 'Resolver y liquidar apuestas'),
 ('finance.deposits.review', 'Revisar solicitudes de depósito'),
 ('finance.withdrawals.review', 'Revisar solicitudes de retiro'),
 ('finance.withdrawals.second_approve', 'Emitir segunda aprobación de retiros'),
 ('finance.balance.adjust', 'Ajustar manualmente el saldo de usuarios con motivo y auditoría'),
 ('reports.view', 'Consultar estadísticas e informes'),
 ('promotions.manage', 'Gestionar promociones'),
 ('support.manage', 'Gestionar solicitudes de soporte'),
 ('audit.view', 'Consultar auditoría'),
 ('settings.manage', 'Modificar configuración global'),
 ('admins.manage', 'Crear administradores y asignar permisos'),
 ('responsible_gaming.manage', 'Gestionar controles de juego responsable'),
 ('security.manage', 'Gestionar controles de seguridad');

-- Legacy administrators receive the general role to preserve current access during migration.
-- They do not become superadministrators. A separately controlled bootstrap grants super_admin.
INSERT INTO admin_user_roles (user_id, role_id)
SELECT u.id, r.id FROM users u JOIN admin_roles r ON r.key = 'general_admin'
WHERE u.role = 'admin'
ON CONFLICT DO NOTHING;

-- Superadmin receives every permission; specialized roles receive only their domain permissions.
INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM admin_roles r CROSS JOIN admin_permissions p
WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM admin_roles r JOIN admin_permissions p ON p.key IN
 ('dashboard.view','users.read','users.manage','events.manage','bets.read','bets.settle',
  'finance.deposits.review','finance.withdrawals.review','finance.balance.adjust','reports.view','promotions.manage',
  'support.manage','audit.view','responsible_gaming.manage','security.manage')
WHERE r.key = 'general_admin'
ON CONFLICT DO NOTHING;

INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM admin_roles r JOIN admin_permissions p ON p.key IN
 ('dashboard.view','finance.deposits.review','finance.withdrawals.review','finance.withdrawals.second_approve','finance.balance.adjust','reports.view','audit.view')
WHERE r.key = 'finance_admin'
ON CONFLICT DO NOTHING;

INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM admin_roles r JOIN admin_permissions p ON p.key IN
 ('dashboard.view','events.manage','bets.read','bets.settle','reports.view')
WHERE r.key = 'event_admin'
ON CONFLICT DO NOTHING;

INSERT INTO admin_role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM admin_roles r JOIN admin_permissions p ON p.key IN
 ('dashboard.view','users.read','support.manage')
WHERE r.key = 'support_admin'
ON CONFLICT DO NOTHING;
