-- ============================================================
-- BetPro - snapshot LEGACY de esquema (migraciones 0000–0004; NO es el esquema actual completo).
-- Solo se conserva para pruebas de compatibilidad/fixtures de CI. No usar para crear una base operativa.
-- Para una base nueva, deja que la API aplique el journal completo lib/db/drizzle antes de recibir tráfico.
-- En una base existente, respalda y revisa el historial drizzle.__drizzle_migrations antes de cualquier cambio.
-- Este script NO crea usuarios ni saldos: usa
--   ADMIN_EMAIL=... ADMIN_PASSWORD=... pnpm --filter @workspace/scripts run create-admin
-- ============================================================

-- ===== migración 0000_fast_spectrum =====
CREATE TYPE "public"."user_role" AS ENUM('user', 'admin');CREATE TYPE "public"."user_status" AS ENUM('active', 'blocked');CREATE TYPE "public"."event_status" AS ENUM('upcoming', 'live', 'finished', 'cancelled', 'suspended');CREATE TYPE "public"."market_type" AS ENUM('winner', 'double_chance', 'over_under', 'handicap', 'both_score', 'exact_score', 'first_goal', 'last_goal', 'cards', 'corners', 'first_half', 'second_half', 'custom');CREATE TYPE "public"."bet_selection_status" AS ENUM('pending', 'won', 'lost', 'cancelled');CREATE TYPE "public"."bet_status" AS ENUM('pending', 'won', 'lost', 'cancelled', 'cashed_out');CREATE TYPE "public"."bet_type" AS ENUM('single', 'combined', 'multiple', 'system');CREATE TYPE "public"."deposit_status" AS ENUM('pending', 'approved', 'rejected', 'more_info');CREATE TYPE "public"."payment_method" AS ENUM('transfermovil', 'enzona', 'saldo_movil', 'crypto');CREATE TYPE "public"."withdrawal_status" AS ENUM('pending', 'completed', 'rejected');CREATE TYPE "public"."transaction_type" AS ENUM('deposit', 'withdrawal', 'bet', 'win', 'refund', 'adjustment');CREATE TYPE "public"."notification_type" AS ENUM('deposit', 'withdrawal', 'bet', 'system');CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"username" text NOT NULL,
	"email" text NOT NULL,
	"phone" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "user_role" DEFAULT 'user' NOT NULL,
	"status" "user_status" DEFAULT 'active' NOT NULL,
	"balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"retained_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"reset_token" text,
	"reset_token_expiry" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username"),
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
CREATE TABLE "leagues" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sport_id" integer NOT NULL,
	"country" text NOT NULL,
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sportscore_selected" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "sports" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"icon" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "sports_slug_unique" UNIQUE("slug")
);
CREATE TABLE "teams" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"sport_id" integer NOT NULL,
	"league_id" integer,
	"country" text NOT NULL,
	"logo_url" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "events" (
	"id" serial PRIMARY KEY NOT NULL,
	"sport_id" integer NOT NULL,
	"league_id" integer NOT NULL,
	"home_team_id" integer NOT NULL,
	"away_team_id" integer NOT NULL,
	"start_time" timestamp NOT NULL,
	"status" "event_status" DEFAULT 'upcoming' NOT NULL,
	"home_score" integer,
	"away_score" integer,
	"is_featured" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "markets" (
	"id" serial PRIMARY KEY NOT NULL,
	"event_id" integer NOT NULL,
	"type" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "odds" (
	"id" serial PRIMARY KEY NOT NULL,
	"market_id" integer NOT NULL,
	"label" text NOT NULL,
	"value" numeric(8, 2) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "bet_selections" (
	"id" serial PRIMARY KEY NOT NULL,
	"bet_id" integer NOT NULL,
	"event_id" integer NOT NULL,
	"market_id" integer NOT NULL,
	"odds_id" integer NOT NULL,
	"odds_value" numeric(8, 2) NOT NULL,
	"odds_label" text NOT NULL,
	"market_name" text NOT NULL,
	"event_name" text NOT NULL,
	"status" "bet_selection_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "bets" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" "bet_type" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"total_odds" numeric(8, 2) NOT NULL,
	"potential_win" numeric(18, 2) NOT NULL,
	"actual_win" numeric(18, 2),
	"status" "bet_status" DEFAULT 'pending' NOT NULL,
	"admin_notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"settled_at" timestamp
);
CREATE TABLE "deposits" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"method" "payment_method" NOT NULL,
	"from_phone" text,
	"reference" text,
	"tx_hash" text,
	"proof_image_url" text,
	"notes" text,
	"status" "deposit_status" DEFAULT 'pending' NOT NULL,
	"admin_notes" text,
	"reviewed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "withdrawals" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"method" "payment_method" NOT NULL,
	"to_phone" text NOT NULL,
	"holder_name" text NOT NULL,
	"notes" text,
	"status" "withdrawal_status" DEFAULT 'pending' NOT NULL,
	"admin_notes" text,
	"reviewed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" "transaction_type" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"description" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "notifications" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"is_read" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" integer,
	"performed_by" integer NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "settings" (
	"id" serial PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "settings_key_unique" UNIQUE("key")
);
ALTER TABLE "leagues" ADD CONSTRAINT "leagues_sport_id_sports_id_fk" FOREIGN KEY ("sport_id") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "teams" ADD CONSTRAINT "teams_sport_id_sports_id_fk" FOREIGN KEY ("sport_id") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "teams" ADD CONSTRAINT "teams_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "events" ADD CONSTRAINT "events_sport_id_sports_id_fk" FOREIGN KEY ("sport_id") REFERENCES "public"."sports"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "events" ADD CONSTRAINT "events_league_id_leagues_id_fk" FOREIGN KEY ("league_id") REFERENCES "public"."leagues"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "events" ADD CONSTRAINT "events_home_team_id_teams_id_fk" FOREIGN KEY ("home_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "events" ADD CONSTRAINT "events_away_team_id_teams_id_fk" FOREIGN KEY ("away_team_id") REFERENCES "public"."teams"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "markets" ADD CONSTRAINT "markets_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "odds" ADD CONSTRAINT "odds_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_selections" ADD CONSTRAINT "bet_selections_bet_id_bets_id_fk" FOREIGN KEY ("bet_id") REFERENCES "public"."bets"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_selections" ADD CONSTRAINT "bet_selections_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_selections" ADD CONSTRAINT "bet_selections_market_id_markets_id_fk" FOREIGN KEY ("market_id") REFERENCES "public"."markets"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_selections" ADD CONSTRAINT "bet_selections_odds_id_odds_id_fk" FOREIGN KEY ("odds_id") REFERENCES "public"."odds"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bets" ADD CONSTRAINT "bets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "deposits" ADD CONSTRAINT "deposits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_performed_by_users_id_fk" FOREIGN KEY ("performed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;

-- ===== migración 0001_fixed_domino =====
CREATE TYPE "public"."support_ticket_priority" AS ENUM('low', 'normal', 'high', 'urgent');CREATE TYPE "public"."support_ticket_status" AS ENUM('open', 'in_progress', 'waiting_user', 'resolved', 'closed');CREATE TABLE "favorites" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"event_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "favorites_user_event_unique" UNIQUE("user_id","event_id")
);
CREATE TABLE "support_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"ticket_id" integer NOT NULL,
	"sender_id" integer NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "support_tickets" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"subject" text NOT NULL,
	"category" text NOT NULL,
	"status" "support_ticket_status" DEFAULT 'open' NOT NULL,
	"priority" "support_ticket_priority" DEFAULT 'normal' NOT NULL,
	"assigned_to" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "user_two_factor" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"secret_encrypted" text,
	"pending_secret_encrypted" text,
	"recovery_codes_hash" text,
	"last_used_counter" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_two_factor_user_id_unique" UNIQUE("user_id")
);
CREATE TABLE "bet_funding_allocations" (
	"id" serial PRIMARY KEY NOT NULL,
	"bet_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
CREATE TABLE "user_payment_balances" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"method" "payment_method" NOT NULL,
	"available_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"retained_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
ALTER TABLE "users" ADD COLUMN "daily_bet_limit" numeric(18, 2);ALTER TABLE "users" ADD COLUMN "weekly_bet_limit" numeric(18, 2);ALTER TABLE "users" ADD COLUMN "monthly_bet_limit" numeric(18, 2);ALTER TABLE "users" ADD COLUMN "self_excluded_until" timestamp;ALTER TABLE "favorites" ADD CONSTRAINT "favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "favorites" ADD CONSTRAINT "favorites_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_ticket_id_support_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."support_tickets"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "support_messages" ADD CONSTRAINT "support_messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "support_tickets" ADD CONSTRAINT "support_tickets_assigned_to_users_id_fk" FOREIGN KEY ("assigned_to") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "user_two_factor" ADD CONSTRAINT "user_two_factor_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_funding_allocations" ADD CONSTRAINT "bet_funding_allocations_bet_id_bets_id_fk" FOREIGN KEY ("bet_id") REFERENCES "public"."bets"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "bet_funding_allocations" ADD CONSTRAINT "bet_funding_allocations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;ALTER TABLE "user_payment_balances" ADD CONSTRAINT "user_payment_balances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;CREATE UNIQUE INDEX "user_two_factor_user_id_idx" ON "user_two_factor" USING btree ("user_id");CREATE UNIQUE INDEX "user_payment_balances_user_method_idx" ON "user_payment_balances" USING btree ("user_id","method");

-- ===== migración 0002_tokens_indexes_checks =====
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "tokens_valid_after" timestamp;
UPDATE "deposits" SET "reference" = upper(trim("reference")) WHERE "reference" IS NOT NULL;
UPDATE "deposits" SET "tx_hash" = lower(trim("tx_hash")) WHERE "tx_hash" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "bets_user_created_idx" ON "bets" USING btree ("user_id","created_at");
CREATE INDEX IF NOT EXISTS "bets_status_idx" ON "bets" USING btree ("status");
CREATE INDEX IF NOT EXISTS "bet_selections_bet_idx" ON "bet_selections" USING btree ("bet_id");
CREATE INDEX IF NOT EXISTS "bet_selections_event_status_idx" ON "bet_selections" USING btree ("event_id","status");
CREATE INDEX IF NOT EXISTS "bet_funding_allocations_bet_idx" ON "bet_funding_allocations" USING btree ("bet_id");
CREATE INDEX IF NOT EXISTS "odds_market_idx" ON "odds" USING btree ("market_id");
CREATE INDEX IF NOT EXISTS "markets_event_idx" ON "markets" USING btree ("event_id");
CREATE INDEX IF NOT EXISTS "events_status_start_idx" ON "events" USING btree ("status","start_time");
CREATE INDEX IF NOT EXISTS "events_league_idx" ON "events" USING btree ("league_id");
CREATE INDEX IF NOT EXISTS "transactions_user_created_idx" ON "transactions" USING btree ("user_id","created_at");
CREATE INDEX IF NOT EXISTS "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");
CREATE INDEX IF NOT EXISTS "withdrawals_user_status_idx" ON "withdrawals" USING btree ("user_id","status");
CREATE INDEX IF NOT EXISTS "withdrawals_status_created_idx" ON "withdrawals" USING btree ("status","created_at");
CREATE INDEX IF NOT EXISTS "deposits_user_status_idx" ON "deposits" USING btree ("user_id","status");
CREATE INDEX IF NOT EXISTS "deposits_status_created_idx" ON "deposits" USING btree ("status","created_at");
CREATE INDEX IF NOT EXISTS "audit_log_created_idx" ON "audit_log" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "support_tickets_user_idx" ON "support_tickets" USING btree ("user_id");
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "deposits" WHERE reference IS NOT NULL AND status <> 'rejected' GROUP BY method, upper(reference) HAVING count(*) > 1) THEN
    RAISE NOTICE 'No se creó el índice único deposits_method_reference_active_idx: hay valores duplicados que debes revisar a mano';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "deposits_method_reference_active_idx" ON "deposits" USING btree ("method","reference") WHERE reference IS NOT NULL AND status <> 'rejected';
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "deposits" WHERE tx_hash IS NOT NULL AND status <> 'rejected' GROUP BY lower(tx_hash) HAVING count(*) > 1) THEN
    RAISE NOTICE 'No se creó el índice único deposits_tx_hash_active_idx: hay valores duplicados que debes revisar a mano';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "deposits_tx_hash_active_idx" ON "deposits" USING btree ("tx_hash") WHERE tx_hash IS NOT NULL AND status <> 'rejected';
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_balance_nonneg') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_balance_nonneg" CHECK (balance >= 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_retained_balance_nonneg') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_retained_balance_nonneg" CHECK (retained_balance >= 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_payment_balances_available_nonneg') THEN
    ALTER TABLE "user_payment_balances" ADD CONSTRAINT "user_payment_balances_available_nonneg" CHECK (available_balance >= 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_payment_balances_retained_nonneg') THEN
    ALTER TABLE "user_payment_balances" ADD CONSTRAINT "user_payment_balances_retained_nonneg" CHECK (retained_balance >= 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bets_amount_positive') THEN
    ALTER TABLE "bets" ADD CONSTRAINT "bets_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deposits_amount_positive') THEN
    ALTER TABLE "deposits" ADD CONSTRAINT "deposits_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'withdrawals_amount_positive') THEN
    ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;

-- ===== migración 0003_terms_accepted =====
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "terms_accepted_at" timestamp;

-- ===== migración 0004_email_verification =====
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" timestamp;ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verify_token" text;ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verify_expiry" timestamp;-- Las cuentas que ya existían se dan por verificadas (antes no había verificación).
UPDATE "users" SET "email_verified_at" = "created_at" WHERE "email_verified_at" IS NULL;

-- ============================================================
-- DATOS INICIALES (deportes, ligas, equipos y eventos de ejemplo)
-- ============================================================

-- Sports
INSERT INTO "sports" ("name","slug","icon") VALUES
  ('Fútbol','futbol','⚽'),
  ('Baloncesto','baloncesto','🏀'),
  ('Béisbol','beisbol','⚾'),
  ('Tenis','tenis','🎾'),
  ('Voleibol','voleibol','🏐'),
  ('Boxeo','boxeo','🥊'),
  ('MMA','mma','🥋'),
  ('Fórmula 1','formula1','🏎️');

-- Leagues
INSERT INTO "leagues" ("name","sport_id","country") VALUES
  ('Premier League',1,'Inglaterra'),
  ('La Liga',1,'España'),
  ('Serie A',1,'Italia'),
  ('Bundesliga',1,'Alemania'),
  ('Liga Cubana de Fútbol',1,'Cuba'),
  ('Serie Nacional de Béisbol',3,'Cuba'),
  ('NBA',2,'EE.UU.'),
  ('ATP Tour',4,'Internacional');

-- Teams
INSERT INTO "teams" ("name","sport_id","league_id","country") VALUES
  ('Manchester City',1,1,'Inglaterra'),
  ('Arsenal',1,1,'Inglaterra'),
  ('Liverpool',1,1,'Inglaterra'),
  ('Chelsea',1,1,'Inglaterra'),
  ('Manchester United',1,1,'Inglaterra'),
  ('Tottenham',1,1,'Inglaterra'),
  ('Real Madrid',1,2,'España'),
  ('Barcelona',1,2,'España'),
  ('Atlético de Madrid',1,2,'España'),
  ('Sevilla',1,2,'España'),
  ('Los Angeles Lakers',2,7,'EE.UU.'),
  ('Golden State Warriors',2,7,'EE.UU.'),
  ('Industriales',3,6,'Cuba'),
  ('Santiago de Cuba',3,6,'Cuba');
