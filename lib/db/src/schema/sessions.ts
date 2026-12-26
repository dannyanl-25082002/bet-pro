import { pgTable, uuid, integer, text, timestamp, bigserial, jsonb, index, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const authSessionsTable = pgTable("auth_sessions", {
  id: uuid("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  absoluteExpiresAt: timestamp("absolute_expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revocationReason: text("revocation_reason"),
}, (table) => ({
  userIdx: index("auth_sessions_user_id_idx").on(table.userId),
  expiresIdx: index("auth_sessions_expires_at_idx").on(table.expiresAt),
}));

export const authRefreshTokensTable = pgTable("auth_refresh_tokens", {
  id: uuid("id").primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => authSessionsTable.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  issuedAt: timestamp("issued_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  replacedBy: uuid("replaced_by"),
}, (table) => ({
  tokenHashUnique: uniqueIndex("auth_refresh_tokens_hash_idx").on(table.tokenHash),
  sessionIdx: index("auth_refresh_tokens_session_id_idx").on(table.sessionId),
}));

export const authSessionAuditTable = pgTable("auth_session_audit", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  sessionId: uuid("session_id"),
  action: text("action").notNull(),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userIdx: index("auth_session_audit_user_id_idx").on(table.userId, table.createdAt),
  sessionIdx: index("auth_session_audit_session_id_idx").on(table.sessionId, table.createdAt),
}));

export type AuthSession = typeof authSessionsTable.$inferSelect;
