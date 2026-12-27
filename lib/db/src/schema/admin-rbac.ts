import { pgTable, serial, integer, text, timestamp, boolean, primaryKey, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const adminRolesTable = pgTable("admin_roles", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  name: text("name").notNull(),
  isSystem: boolean("is_system").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const adminPermissionsTable = pgTable("admin_permissions", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(),
  description: text("description").notNull(),
});

export const adminUserRolesTable = pgTable("admin_user_roles", {
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  roleId: integer("role_id").notNull().references(() => adminRolesTable.id, { onDelete: "restrict" }),
  assignedBy: integer("assigned_by").references(() => usersTable.id, { onDelete: "set null" }),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.userId, table.roleId] }),
  roleIdx: index("admin_user_roles_role_id_idx").on(table.roleId),
}));

export const adminRolePermissionsTable = pgTable("admin_role_permissions", {
  roleId: integer("role_id").notNull().references(() => adminRolesTable.id, { onDelete: "cascade" }),
  permissionId: integer("permission_id").notNull().references(() => adminPermissionsTable.id, { onDelete: "cascade" }),
}, (table) => ({
  pk: primaryKey({ columns: [table.roleId, table.permissionId] }),
  permissionIdx: index("admin_role_permissions_permission_id_idx").on(table.permissionId),
}));
