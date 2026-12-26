import { pgTable, serial, integer, timestamp, pgEnum, text, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const supportTicketStatusEnum = pgEnum("support_ticket_status", ["open", "in_progress", "waiting_user", "resolved", "closed"]);
export const supportTicketPriorityEnum = pgEnum("support_ticket_priority", ["low", "normal", "high", "urgent"]);

export const supportTicketsTable = pgTable("support_tickets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  subject: text("subject").notNull(),
  category: text("category").notNull(),
  status: supportTicketStatusEnum("status").notNull().default("open"),
  priority: supportTicketPriorityEnum("priority").notNull().default("normal"),
  assignedTo: integer("assigned_to").references(() => usersTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  supportTicketsUserIdx: index("support_tickets_user_idx").on(table.userId),
}));

export const supportMessagesTable = pgTable("support_messages", {
  id: serial("id").primaryKey(),
  ticketId: integer("ticket_id").notNull().references(() => supportTicketsTable.id),
  senderId: integer("sender_id").notNull().references(() => usersTable.id),
  message: text("message").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export type SupportTicket = typeof supportTicketsTable.$inferSelect;
export type SupportMessage = typeof supportMessagesTable.$inferSelect;