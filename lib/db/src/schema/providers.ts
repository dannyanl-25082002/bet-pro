import { pgTable, serial, integer, text, boolean, timestamp, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { sportsTable } from "./sports";

/**
 * Registry of sports-data providers. A provider is not enabled until its
 * commercial-use terms and the intended jurisdiction have been reviewed.
 */
export const sportsProvidersTable = pgTable("sports_providers", {
  id: serial("id").primaryKey(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  supportsLive: boolean("supports_live").notNull().default(false),
  minPollIntervalSeconds: integer("min_poll_interval_seconds").notNull().default(60),
  commercialStatus: text("commercial_status").notNull().default("unverified"),
  termsUrl: text("terms_url"),
  attributionText: text("attribution_text"),
  attributionUrl: text("attribution_url"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  providerCommercialStatusCheck: check("sports_providers_commercial_status_check",
    sql`${table.commercialStatus} IN ('unverified', 'approved', 'restricted', 'rejected')`),
  providerPollIntervalCheck: check("sports_providers_poll_interval_check", sql`${table.minPollIntervalSeconds} >= 15`),
  providerEnabledAuthorizationCheck: check("sports_providers_enabled_authorization_check", sql`
    NOT ${table.enabled} OR (
      ${table.commercialStatus} = 'approved'
      AND ${table.termsUrl} IS NOT NULL
      AND length(trim(${table.termsUrl})) > 0
    )
  `),
}));

/**
 * External identifiers are scoped to a provider and entity type. Internal IDs
 * remain stable, so a second provider can map to the same BetPro event/team.
 */
export const providerEntityMappingsTable = pgTable("provider_entity_mappings", {
  id: serial("id").primaryKey(),
  providerId: integer("provider_id").notNull().references(() => sportsProvidersTable.id, { onDelete: "cascade" }),
  entityType: text("entity_type").notNull(),
  internalId: integer("internal_id").notNull(),
  externalId: text("external_id").notNull(),
  externalParentId: text("external_parent_id"),
  externalName: text("external_name"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  providerEntityExternalUnique: uniqueIndex("provider_entity_mappings_external_unique")
    .on(table.providerId, table.entityType, table.externalId),
  providerEntityInternalIdx: index("provider_entity_mappings_internal_idx")
    .on(table.entityType, table.internalId),
  providerEntityTypeCheck: check("provider_entity_mappings_type_check",
    sql`${table.entityType} IN ('sport', 'competition', 'team', 'player', 'event', 'participant')`),
}));

export const providerSyncRunsTable = pgTable("provider_sync_runs", {
  id: serial("id").primaryKey(),
  providerId: integer("provider_id").notNull().references(() => sportsProvidersTable.id, { onDelete: "cascade" }),
  sportId: integer("sport_id").references(() => sportsTable.id, { onDelete: "set null" }),
  status: text("status").notNull(),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  finishedAt: timestamp("finished_at"),
  fetchedCount: integer("fetched_count").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  updatedCount: integer("updated_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  errorCode: text("error_code"),
  message: text("message"),
}, (table) => ({
  providerSyncRunsProviderIdx: index("provider_sync_runs_provider_idx").on(table.providerId, table.startedAt),
  providerSyncRunsSportIdx: index("provider_sync_runs_sport_idx").on(table.sportId, table.startedAt),
  providerSyncRunsStatusCheck: check("provider_sync_runs_status_check",
    sql`${table.status} IN ('running', 'success', 'partial', 'failed', 'skipped')`),
}));

export const providerSyncStateTable = pgTable("provider_sync_state", {
  id: serial("id").primaryKey(),
  providerId: integer("provider_id").notNull().references(() => sportsProvidersTable.id, { onDelete: "cascade" }),
  sportId: integer("sport_id").references(() => sportsTable.id, { onDelete: "cascade" }),
  stateKey: text("state_key").notNull(),
  stateValue: text("state_value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, (table) => ({
  providerSyncStateUnique: uniqueIndex("provider_sync_state_unique")
    .on(table.providerId, sql`COALESCE(${table.sportId}, 0)`, table.stateKey),
}));

export type SportsProvider = typeof sportsProvidersTable.$inferSelect;
export type ProviderEntityMapping = typeof providerEntityMappingsTable.$inferSelect;
export type ProviderSyncRun = typeof providerSyncRunsTable.$inferSelect;
