import { pgTable, serial, integer, boolean, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { usersTable } from "./users";

export const userTwoFactorTable = pgTable("user_two_factor", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id).unique(),
  enabled: boolean("enabled").notNull().default(false),
  secretEncrypted: text("secret_encrypted"),
  pendingSecretEncrypted: text("pending_secret_encrypted"),
  recoveryCodesHash: text("recovery_codes_hash"),
  lastUsedCounter: integer("last_used_counter"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  userIdUnique: uniqueIndex("user_two_factor_user_id_idx").on(table.userId),
}));

export type UserTwoFactor = typeof userTwoFactorTable.$inferSelect;