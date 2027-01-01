import { pgTable, serial, text, boolean, integer, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const sportsTable = pgTable("sports", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  externalId: integer("external_id").unique(),
  icon: text("icon").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const leaguesTable = pgTable("leagues", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  externalId: integer("external_id").unique(),
  sportScoreSlug: text("sportscore_slug"),
  sportId: integer("sport_id").notNull().references(() => sportsTable.id),
  country: text("country").notNull(),
  logoUrl: text("logo_url"),
  isActive: boolean("is_active").notNull().default(true),
  sportScoreSelected: boolean("sportscore_selected").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const teamsTable = pgTable("teams", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  externalId: integer("external_id").unique(),
  sportId: integer("sport_id").notNull().references(() => sportsTable.id),
  leagueId: integer("league_id").references(() => leaguesTable.id),
  country: text("country").notNull(),
  logoUrl: text("logo_url"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertSportSchema = createInsertSchema(sportsTable).omit({ id: true, createdAt: true });
export const insertLeagueSchema = createInsertSchema(leaguesTable).omit({ id: true, createdAt: true });
export const insertTeamSchema = createInsertSchema(teamsTable).omit({ id: true, createdAt: true });

export type Sport = typeof sportsTable.$inferSelect;
export type League = typeof leaguesTable.$inferSelect;
export type Team = typeof teamsTable.$inferSelect;
