CREATE TYPE "organization_status" AS ENUM ('active','suspended');
CREATE TYPE "organization_member_role" AS ENUM ('owner','admin','manager','finance','support','agent','member');
CREATE TYPE "organization_member_status" AS ENUM ('invited','active','suspended');

CREATE TABLE "organizations" (
 "id" serial PRIMARY KEY,
 "name" text NOT NULL,
 "slug" text NOT NULL,
 "legal_name" text,
 "status" "organization_status" NOT NULL DEFAULT 'active',
 "country_code" text NOT NULL DEFAULT 'CU',
 "default_currency" text NOT NULL DEFAULT 'CUP',
 "timezone" text NOT NULL DEFAULT 'America/Havana',
 "locale" text NOT NULL DEFAULT 'es-CU',
 "demo_only" boolean NOT NULL DEFAULT true,
 "real_money_enabled" boolean NOT NULL DEFAULT false,
 "feature_flags" jsonb NOT NULL DEFAULT '{}'::jsonb,
 "created_by" integer REFERENCES "users"("id"),
 "created_at" timestamp NOT NULL DEFAULT now(),
 "updated_at" timestamp NOT NULL DEFAULT now(),
 CONSTRAINT "organizations_slug_unique" UNIQUE ("slug"),
 CONSTRAINT "organizations_country_check" CHECK ("country_code" = 'CU'),
 CONSTRAINT "organizations_currency_check" CHECK ("default_currency" ~ '^[A-Z]{3}$'),
 CONSTRAINT "organizations_demo_only_check" CHECK ("demo_only" = true AND "real_money_enabled" = false)
);
CREATE INDEX "organizations_status_idx" ON "organizations" ("status");

CREATE TABLE "organization_memberships" (
 "id" serial PRIMARY KEY,
 "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
 "user_id" integer REFERENCES "users"("id") ON DELETE CASCADE,
 "invited_email" text,
 "role" "organization_member_role" NOT NULL DEFAULT 'member',
 "status" "organization_member_status" NOT NULL DEFAULT 'active',
 "invited_by" integer REFERENCES "users"("id"),
 "created_at" timestamp NOT NULL DEFAULT now(),
 "updated_at" timestamp NOT NULL DEFAULT now(),
 CONSTRAINT "organization_memberships_identity_check" CHECK (("user_id" IS NOT NULL AND "invited_email" IS NULL) OR ("user_id" IS NULL AND "invited_email" IS NOT NULL)),
 CONSTRAINT "organization_memberships_org_user_unique" UNIQUE ("organization_id","user_id")
);
CREATE UNIQUE INDEX "organization_memberships_org_email_unique" ON "organization_memberships" ("organization_id","invited_email") WHERE "invited_email" IS NOT NULL;
CREATE INDEX "organization_memberships_user_idx" ON "organization_memberships" ("user_id","status");
CREATE INDEX "organization_memberships_org_idx" ON "organization_memberships" ("organization_id","status");

CREATE TABLE "organization_branches" (
 "id" serial PRIMARY KEY,
 "organization_id" integer NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
 "name" text NOT NULL,
 "code" text NOT NULL,
 "currency" text NOT NULL DEFAULT 'CUP',
 "timezone" text NOT NULL DEFAULT 'America/Havana',
 "locale" text NOT NULL DEFAULT 'es-CU',
 "status" text NOT NULL DEFAULT 'active',
 "created_at" timestamp NOT NULL DEFAULT now(),
 "updated_at" timestamp NOT NULL DEFAULT now(),
 CONSTRAINT "organization_branches_org_code_unique" UNIQUE ("organization_id","code"),
 CONSTRAINT "organization_branches_status_check" CHECK ("status" IN ('active','closed'))
);
CREATE INDEX "organization_branches_org_idx" ON "organization_branches" ("organization_id","status");

-- Mantiene intactos los registros existentes y los vincula a un único tenant legado cubano.
INSERT INTO "organizations" ("name","slug","country_code","default_currency","timezone","locale")
VALUES ('BetPro Cuba','betpro-cuba','CU','CUP','America/Havana','es-CU')
ON CONFLICT ("slug") DO NOTHING;
INSERT INTO "organization_memberships" ("organization_id","user_id","role","status")
SELECT o.id,u.id,'member','active' FROM "organizations" o CROSS JOIN "users" u
WHERE o.slug='betpro-cuba' ON CONFLICT ("organization_id","user_id") DO NOTHING;
INSERT INTO "organization_branches" ("organization_id","name","code")
SELECT id,'Sede principal','MAIN' FROM "organizations" WHERE slug='betpro-cuba'
ON CONFLICT ("organization_id","code") DO NOTHING;
