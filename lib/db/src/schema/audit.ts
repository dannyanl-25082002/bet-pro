import { pgTable, serial, integer, timestamp, text, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const auditLogTable = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: integer("entity_id"),
  performedBy: integer("performed_by").notNull().references(() => usersTable.id),
  details: text("details").notNull().default(""),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  auditLogCreatedIdx: index("audit_log_created_idx").on(table.createdAt),
}));

export type AuditEntry = typeof auditLogTable.$inferSelect;
