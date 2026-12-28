import { integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { sportsProvidersTable } from "./providers";
import { usersTable } from "./users";

/** Encrypted provider credentials. Plaintext is never persisted or returned by the API. */
export const sportsProviderSecretsTable = pgTable("sports_provider_secrets", {
  providerId: integer("provider_id").primaryKey().references(() => sportsProvidersTable.id, { onDelete: "cascade" }),
  ciphertext: text("ciphertext").notNull(),
  nonce: text("nonce").notNull(),
  authTag: text("auth_tag").notNull(),
  keyVersion: integer("key_version").notNull().default(1),
  authHeaderName: text("auth_header_name").notNull().default("Authorization"),
  authPrefix: text("auth_prefix").notNull().default("Bearer "),
  updatedBy: integer("updated_by").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
