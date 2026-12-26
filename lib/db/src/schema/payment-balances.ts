import { pgTable, serial, integer, timestamp, decimal, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";
import { paymentMethodEnum } from "./deposits";
import { betsTable } from "./bets";

export const userPaymentBalancesTable = pgTable("user_payment_balances", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  method: paymentMethodEnum("method").notNull(),
  availableBalance: decimal("available_balance", { precision: 18, scale: 2 }).notNull().default("0"),
  retainedBalance: decimal("retained_balance", { precision: 18, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userMethodUnique: uniqueIndex("user_payment_balances_user_method_idx").on(table.userId, table.method),
  userPaymentBalancesAvailableNonneg: check("user_payment_balances_available_nonneg", sql`available_balance >= 0`),
  userPaymentBalancesRetainedNonneg: check("user_payment_balances_retained_nonneg", sql`retained_balance >= 0`),
}));

export const betFundingAllocationsTable = pgTable("bet_funding_allocations", {
  id: serial("id").primaryKey(),
  betId: integer("bet_id").notNull().references(() => betsTable.id),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  method: paymentMethodEnum("method").notNull(),
  amount: decimal("amount", { precision: 18, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  betFundingAllocationsBetIdx: index("bet_funding_allocations_bet_idx").on(table.betId),
}));

export type UserPaymentBalance = typeof userPaymentBalancesTable.$inferSelect;
export type BetFundingAllocation = typeof betFundingAllocationsTable.$inferSelect;