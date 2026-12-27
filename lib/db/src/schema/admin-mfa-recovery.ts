import { pgTable, serial, integer, text, timestamp, uuid, uniqueIndex, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

/**
 * Append-only record of two-person MFA recovery operations.
 * Approval token hashes are persisted to make each authorization credential single-use.
 */
export const adminMfaRecoveryEventsTable = pgTable("admin_mfa_recovery_events", {
  incidentId: uuid("incident_id").primaryKey(),
  targetUserId: integer("target_user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  approver1Id: text("approver_1_id").notNull(),
  approver2Id: text("approver_2_id").notNull(),
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  targetIdx: index("admin_mfa_recovery_events_target_idx").on(table.targetUserId, table.createdAt),
}));

export const adminMfaRecoveryApprovalsTable = pgTable("admin_mfa_recovery_approvals", {
  id: serial("id").primaryKey(),
  incidentId: uuid("incident_id").notNull().references(() => adminMfaRecoveryEventsTable.incidentId, { onDelete: "restrict" }),
  approverId: text("approver_id").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  incidentApproverUnique: uniqueIndex("admin_mfa_recovery_approvals_incident_approver_idx").on(table.incidentId, table.approverId),
}));

export type AdminMfaRecoveryEvent = typeof adminMfaRecoveryEventsTable.$inferSelect;
