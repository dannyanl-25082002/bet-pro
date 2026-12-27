import { pgTable, serial, integer, text, timestamp, pgEnum, boolean, jsonb, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./users";

export const organizationStatusEnum = pgEnum("organization_status", ["active", "suspended"]);
export const organizationMemberRoleEnum = pgEnum("organization_member_role", ["owner", "admin", "manager", "finance", "support", "agent", "member"]);
export const organizationMemberStatusEnum = pgEnum("organization_member_status", ["invited", "active", "suspended"]);
export const jurisdictionReviewStatusEnum = pgEnum("jurisdiction_review_status", ["unverified", "under_review", "approved", "rejected"]);

export const organizationsTable = pgTable("organizations", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull(),
  legalName: text("legal_name"),
  status: organizationStatusEnum("status").notNull().default("active"),
  countryCode: text("country_code").notNull().default("US"),
  defaultCurrency: text("default_currency").notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  locale: text("locale").notNull().default("en-US"),
  demoOnly: boolean("demo_only").notNull().default(true),
  realMoneyEnabled: boolean("real_money_enabled").notNull().default(false),
  featureFlags: jsonb("feature_flags").$type<Record<string, boolean>>().notNull().default({}),
  createdBy: integer("created_by").references(() => usersTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  organizationsSlugUnique: uniqueIndex("organizations_slug_unique").on(table.slug),
  organizationsStatusIdx: index("organizations_status_idx").on(table.status),
  organizationsCountryCheck: check("organizations_country_code_check", sql`country_code ~ '^[A-Z]{2}$'`),
  organizationsCurrencyCheck: check("organizations_currency_check", sql`default_currency ~ '^[A-Z]{3}$'`),
  organizationsRealMoneyDisabled: check("organizations_real_money_disabled", sql`real_money_enabled = false`),
}));

export const organizationMembershipsTable = pgTable("organization_memberships", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizationsTable.id, { onDelete: "cascade" }),
  userId: integer("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  invitedEmail: text("invited_email"),
  role: organizationMemberRoleEnum("role").notNull().default("member"),
  status: organizationMemberStatusEnum("status").notNull().default("active"),
  invitedBy: integer("invited_by").references(() => usersTable.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  organizationMembershipUnique: uniqueIndex("organization_memberships_org_user_unique").on(table.organizationId, table.userId),
  organizationMembershipEmailUnique: uniqueIndex("organization_memberships_org_email_unique").on(table.organizationId, table.invitedEmail).where(sql`invited_email IS NOT NULL`),
  organizationMembershipUserIdx: index("organization_memberships_user_idx").on(table.userId, table.status),
  organizationMembershipOrgIdx: index("organization_memberships_org_idx").on(table.organizationId, table.status),
  organizationMembershipIdentityCheck: check("organization_memberships_identity_check", sql`(user_id IS NOT NULL AND invited_email IS NULL) OR (user_id IS NULL AND invited_email IS NOT NULL)`),
}));

export const organizationBranchesTable = pgTable("organization_branches", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizationsTable.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  code: text("code").notNull(),
  countryCode: text("country_code").notNull(),
  currency: text("currency").notNull(),
  timezone: text("timezone").notNull(),
  locale: text("locale").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  organizationBranchCodeUnique: uniqueIndex("organization_branches_org_code_unique").on(table.organizationId, table.code),
  organizationBranchesOrgIdx: index("organization_branches_org_idx").on(table.organizationId, table.status),
  organizationBranchStatusCheck: check("organization_branches_status_check", sql`status IN ('active', 'closed')`),
  organizationBranchCountryCheck: check("organization_branches_country_code_check", sql`country_code ~ '^[A-Z]{2}$'`),
  organizationBranchCurrencyCheck: check("organization_branches_currency_check", sql`currency ~ '^[A-Z]{3}$'`),
}));

export const organizationJurisdictionsTable = pgTable("organization_jurisdictions", {
  id: serial("id").primaryKey(),
  organizationId: integer("organization_id").notNull().references(() => organizationsTable.id, { onDelete: "cascade" }),
  countryCode: text("country_code").notNull(),
  currency: text("currency").notNull(),
  timezone: text("timezone").notNull(),
  reviewStatus: jurisdictionReviewStatusEnum("review_status").notNull().default("unverified"),
  licenseReference: text("license_reference"),
  reviewedAt: timestamp("reviewed_at"),
  reviewedBy: integer("reviewed_by").references(() => usersTable.id),
  launchEnabled: boolean("launch_enabled").notNull().default(false),
  demoOnly: boolean("demo_only").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  organizationJurisdictionUnique: uniqueIndex("organization_jurisdictions_org_country_unique").on(table.organizationId, table.countryCode),
  organizationJurisdictionsOrgIdx: index("organization_jurisdictions_org_idx").on(table.organizationId),
  organizationJurisdictionCountryCheck: check("organization_jurisdictions_country_code_check", sql`country_code ~ '^[A-Z]{2}$'`),
  organizationJurisdictionCurrencyCheck: check("organization_jurisdictions_currency_check", sql`currency ~ '^[A-Z]{3}$'`),
  organizationJurisdictionSafeLaunch: check("organization_jurisdictions_safe_launch_check", sql`launch_enabled = false AND demo_only = true`),
}));

export type Organization = typeof organizationsTable.$inferSelect;
export type OrganizationMembership = typeof organizationMembershipsTable.$inferSelect;
export type OrganizationBranch = typeof organizationBranchesTable.$inferSelect;
export type OrganizationJurisdiction = typeof organizationJurisdictionsTable.$inferSelect;
