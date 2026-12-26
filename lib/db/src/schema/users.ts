import { pgTable, serial, text, timestamp, pgEnum, decimal, boolean, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const userStatusEnum = pgEnum("user_status", ["active", "blocked"]);

export const usersTable = pgTable("users", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  phone: text("phone").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRoleEnum("role").notNull().default("user"),
  status: userStatusEnum("status").notNull().default("active"),
  balance: decimal("balance", { precision: 18, scale: 2 }).notNull().default("0"),
  retainedBalance: decimal("retained_balance", { precision: 18, scale: 2 }).notNull().default("0"),
  dailyBetLimit: decimal("daily_bet_limit", { precision: 18, scale: 2 }),
  weeklyBetLimit: decimal("weekly_bet_limit", { precision: 18, scale: 2 }),
  monthlyBetLimit: decimal("monthly_bet_limit", { precision: 18, scale: 2 }),
  selfExcludedUntil: timestamp("self_excluded_until"),
  resetToken: text("reset_token"),
  resetTokenExpiry: timestamp("reset_token_expiry"),
  // Los tokens emitidos antes de esta fecha dejan de ser válidos (cambio o restablecimiento de contraseña).
  tokensValidAfter: timestamp("tokens_valid_after"),
  // Momento en que el usuario confirmó ser mayor de 18 años y aceptó los términos (constancia de aceptación).
  termsAcceptedAt: timestamp("terms_accepted_at"),
  // Verificación del correo: emailVerifiedAt es null hasta que el usuario abre el enlace que se le envía.
  emailVerifiedAt: timestamp("email_verified_at"),
  emailVerifyToken: text("email_verify_token"),
  emailVerifyExpiry: timestamp("email_verify_expiry"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  usersBalanceNonneg: check("users_balance_nonneg", sql`balance >= 0`),
  usersRetainedBalanceNonneg: check("users_retained_balance_nonneg", sql`retained_balance >= 0`),
}));

export const insertUserSchema = createInsertSchema(usersTable).omit({ id: true, createdAt: true, updatedAt: true, passwordHash: true, resetToken: true, resetTokenExpiry: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof usersTable.$inferSelect;
