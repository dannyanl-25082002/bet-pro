import { pgTable, serial, integer, timestamp, unique } from "drizzle-orm/pg-core";
import { usersTable } from "./users";
import { eventsTable } from "./events";

export const favoritesTable = pgTable("favorites", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  eventId: integer("event_id").notNull().references(() => eventsTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  userEventUnique: unique("favorites_user_event_unique").on(table.userId, table.eventId),
}));

export type Favorite = typeof favoritesTable.$inferSelect;