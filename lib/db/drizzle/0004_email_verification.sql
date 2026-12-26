ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verify_token" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verify_expiry" timestamp;--> statement-breakpoint
-- Las cuentas que ya existían se dan por verificadas (antes no había verificación).
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;