import { pgTable, serial, integer, timestamp, pgEnum, decimal, text, index } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const transactionTypeEnum = pgEnum("transaction_type", ["deposit", "withdrawal", "bet", "win", "refund", "adjustment"]);

export const transactionsTable = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  type: transactionTypeEnum("type").notNull(),
  amount: decimal("amount", { precision: 18, scale: 2 }).notNull(),
  description: text("description").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  transactionsUserCreatedIdx: index("transactions_user_created_idx").on(table.userId, table.createdAt),
}));

export type Transaction = typeof transactionsTable.$inferSelect;
