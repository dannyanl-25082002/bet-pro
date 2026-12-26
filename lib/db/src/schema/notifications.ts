import { pgTable, serial, integer, timestamp, pgEnum, text, boolean, index } from "drizzle-orm/pg-core";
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
