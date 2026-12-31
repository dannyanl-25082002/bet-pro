import { pgTable, serial, bigserial, integer, timestamp, pgEnum, text, boolean, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const notificationTypeEnum = pgEnum("notification_type", ["deposit", "withdrawal", "bet", "system"]);

export const notificationsTable = pgTable("notifications", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  type: notificationTypeEnum("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  isRead: boolean("is_read").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  notificationsUserCreatedIdx: index("notifications_user_created_idx").on(table.userId, table.createdAt),
}));

export type Notification = typeof notificationsTable.$inferSelect;

/** Durable delivery queue; inbox insertion and acknowledgement are committed together. */
export const notificationOutboxTable = pgTable("notification_outbox", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  dedupeKey: text("dedupe_key").notNull().unique("notification_outbox_dedupe_key_unique"),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  type: notificationTypeEnum("type").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  attempts: integer("attempts").notNull().default(0),
  availableAt: timestamp("available_at").notNull().defaultNow(),
  lockedUntil: timestamp("locked_until"),
  deliveredAt: timestamp("delivered_at"),
  failedAt: timestamp("failed_at"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  notificationOutboxPendingIdx: index("notification_outbox_pending_idx")
    .on(table.availableAt, table.createdAt)
    .where(sql`delivered_at IS NULL AND failed_at IS NULL`),
  notificationOutboxAttemptsCheck: check("notification_outbox_attempts_check", sql`attempts >= 0`),
  notificationOutboxTerminalCheck: check(
    "notification_outbox_terminal_state_check",
    sql`NOT (delivered_at IS NOT NULL AND failed_at IS NOT NULL)`,
  ),
}));
