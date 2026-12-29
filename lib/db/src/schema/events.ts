import { pgTable, serial, integer, timestamp, pgEnum, boolean, decimal, text, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { sportsTable, leaguesTable, teamsTable } from "./sports";

export const eventStatusEnum = pgEnum("event_status", ["upcoming", "live", "finished", "cancelled", "suspended"]);
export const marketTypeEnum = pgEnum("market_type", ["winner", "double_chance", "over_under", "handicap", "both_score", "exact_score", "first_goal", "last_goal", "cards", "corners", "first_half", "second_half", "custom"]);

export const eventsTable = pgTable("events", {
  id: serial("id").primaryKey(),
  externalId: integer("external_id").unique(),
  sportId: integer("sport_id").notNull().references(() => sportsTable.id),
  leagueId: integer("league_id").notNull().references(() => leaguesTable.id),
  homeTeamId: integer("home_team_id").notNull().references(() => teamsTable.id),
  awayTeamId: integer("away_team_id").notNull().references(() => teamsTable.id),
  startTime: timestamp("start_time").notNull(),\n  round: text("round"),\n  phase: text("phase"),\n  venue: text("venue"),\n  sportDetails: text("sport_details"),
  status: eventStatusEnum("status").notNull().default("upcoming"),
  homeScore: integer("home_score"),
  awayScore: integer("away_score"),
  isFeatured: boolean("is_featured").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  eventsStatusStartIdx: index("events_status_start_idx").on(table.status, table.startTime),
  eventsLeagueIdx: index("events_league_idx").on(table.leagueId),
}));

export const marketsTable = pgTable("markets", {
  id: serial("id").primaryKey(),
  eventId: integer("event_id").notNull().references(() => eventsTable.id),
  type: text("type").notNull(),
  name: text("name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  isLocked: boolean("is_locked").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  marketsEventIdx: index("markets_event_idx").on(table.eventId),
}));

export const oddsTable = pgTable("odds", {
  id: serial("id").primaryKey(),
  marketId: integer("market_id").notNull().references(() => marketsTable.id),
  label: text("label").notNull(),
  value: decimal("value", { precision: 8, scale: 2 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  oddsMarketIdx: index("odds_market_idx").on(table.marketId),
}));

export const insertEventSchema = createInsertSchema(eventsTable).omit({ id: true, createdAt: true, updatedAt: true });
export const insertMarketSchema = createInsertSchema(marketsTable).omit({ id: true, createdAt: true });
export const insertOddsSchema = createInsertSchema(oddsTable).omit({ id: true, createdAt: true, updatedAt: true });

export type Event = typeof eventsTable.$inferSelect;
export type Market = typeof marketsTable.$inferSelect;
export type Odds = typeof oddsTable.$inferSelect;
