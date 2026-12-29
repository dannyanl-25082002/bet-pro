import { pgTable, serial, integer, timestamp, pgEnum, decimal, text, boolean, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";
import { usersTable } from "./users";

export const depositStatusEnum = pgEnum("deposit_status", ["pending", "approved", "rejected", "more_info"]);
export const paymentMethodEnum = pgEnum("payment_method", ["transfermovil", "enzona", "saldo_movil", "crypto"]);
export const withdrawalStatusEnum = pgEnum("withdrawal_status", ["pending", "completed", "rejected"]);

export const depositsTable = pgTable("deposits", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  amount: decimal("amount", { precision: 18, scale: 2 }).notNull(),
  feePercent: decimal("fee_percent", { precision: 7, scale: 4 }).notNull().default("0"),
  feeAmount: decimal("fee_amount", { precision: 18, scale: 2 }).notNull().default("0"),
  netAmount: decimal("net_amount", { precision: 18, scale: 2 }).notNull().default("0"),
  method: paymentMethodEnum("method").notNull(),
  fromPhone: text("from_phone"),
  reference: text("reference"),
  txHash: text("tx_hash"),
  proofImageUrl: text("proof_image_url"),
  notes: text("notes"),
  status: depositStatusEnum("status").notNull().default("pending"),
  adminNotes: text("admin_notes"),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  // Una referencia (por método) o un hash solo puede estar en depósitos no rechazados.
  activeReferenceUnique: uniqueIndex("deposits_method_reference_active_idx")
    .on(table.method, table.reference)
    .where(sql`reference IS NOT NULL AND status <> 'rejected'`),
  activeTxHashUnique: uniqueIndex("deposits_tx_hash_active_idx")
    .on(table.txHash)
    .where(sql`tx_hash IS NOT NULL AND status <> 'rejected'`),
  userStatusIdx: index("deposits_user_status_idx").on(table.userId, table.status),
  depositsStatusCreatedIdx: index("deposits_status_created_idx").on(table.status, table.createdAt),
  depositsAmountPositive: check("deposits_amount_positive", sql`amount > 0`),
}));

export const withdrawalsTable = pgTable("withdrawals", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => usersTable.id),
  amount: decimal("amount", { precision: 18, scale: 2 }).notNull(),
  feePercent: decimal("fee_percent", { precision: 7, scale: 4 }).notNull().default("0"),
  feeAmount: decimal("fee_amount", { precision: 18, scale: 2 }).notNull().default("0"),
  netAmount: decimal("net_amount", { precision: 18, scale: 2 }).notNull().default("0"),
  method: paymentMethodEnum("method").notNull(),
  toPhone: text("to_phone").notNull(),
  holderName: text("holder_name").notNull(),
  notes: text("notes"),
  status: withdrawalStatusEnum("status").notNull().default("pending"),
  adminNotes: text("admin_notes"),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id, { onDelete: "set null" }),
  secondApprovedBy: integer("second_approved_by").references(() => usersTable.id, { onDelete: "set null" }),
  secondApprovalRequired: boolean("second_approval_required").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  withdrawalsUserStatusIdx: index("withdrawals_user_status_idx").on(table.userId, table.status),
  withdrawalsStatusCreatedIdx: index("withdrawals_status_created_idx").on(table.status, table.createdAt),
  withdrawalsAmountPositive: check("withdrawals_amount_positive", sql`amount > 0`),
}));

export type Deposit = typeof depositsTable.$inferSelect;
export type Withdrawal = typeof withdrawalsTable.$inferSelect;
