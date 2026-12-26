import { pgTable, serial, integer, timestamp, pgEnum, decimal, text, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";
import { eventsTable, marketsTable, oddsTable } from "./events";

export const betTypeEnum = pgEnum("bet_type", ["single", "combined", "multiple", "system"]);
export const betStatusEnum = pgEnum("bet_status", ["pending", "won", "lost", "cancelled", "cashed_out"]);
export const betSelectionStatusEnum = pgEnum("bet_selection_status", ["pending", "won", "lost", "cancelled"]);

export const betsTable = pgTable("bets", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  type: betTypeEnum("type").notNull(),
  amount: decimal("amount", { precision: 18, scale: 2 }).notNull(),
  totalOdds: decimal("total_odds", { precision: 8, scale: 2 }).notNull(),
  potentialWin: decimal("potential_win", { precision: 18, scale: 2 }).notNull(),
  actualWin: decimal("actual_win", { precision: 18, scale: 2 }),
  status: betStatusEnum("status").notNull().default("pending"),
  adminNotes: text("admin_notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  settledAt: timestamp("settled_at"),
}, (table) => ({
  betsUserCreatedIdx: index("bets_user_created_idx").on(table.userId, table.createdAt),
  betsStatusIdx: index("bets_status_idx").on(table.status),
  betsAmountPositive: check("bets_amount_positive", sql`amount > 0`),
}));

export const betSelectionsTable = pgTable("bet_selections", {
  id: serial("id").primaryKey(),
  betId: integer("bet_id").notNull().references(() => betsTable.id),
  eventId: integer("event_id").notNull().references(() => eventsTable.id),
  marketId: integer("market_id").notNull().references(() => marketsTable.id),
  oddsId: integer("odds_id").notNull().references(() => oddsTable.id),
  oddsValue: decimal("odds_value", { precision: 8, scale: 2 }).notNull(),
  oddsLabel: text("odds_label").notNull(),
  marketName: text("market_name").notNull(),
  eventName: text("event_name").notNull(),
  status: betSelectionStatusEnum("status").notNull().default("pending"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  betSelectionsBetIdx: index("bet_selections_bet_idx").on(table.betId),
  betSelectionsEventStatusIdx: index("bet_selections_event_status_idx").on(table.eventId, table.status),
}));

export const insertBetSchema = createInsertSchema(betsTable).omit({ id: true, createdAt: true, settledAt: true });
export type Bet = typeof betsTable.$inferSelect;
export type BetSelection = typeof betSelectionsTable.$inferSelect;
