ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "tokens_valid_after" timestamp;
--> statement-breakpoint
UPDATE "deposits" SET "reference" = upper(trim("reference")) WHERE "reference" IS NOT NULL;
--> statement-breakpoint
UPDATE "deposits" SET "tx_hash" = lower(trim("tx_hash")) WHERE "tx_hash" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bets_user_created_idx" ON "bets" USING btree ("user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bets_status_idx" ON "bets" USING btree ("status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bet_selections_bet_idx" ON "bet_selections" USING btree ("bet_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bet_selections_event_status_idx" ON "bet_selections" USING btree ("event_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bet_funding_allocations_bet_idx" ON "bet_funding_allocations" USING btree ("bet_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "odds_market_idx" ON "odds" USING btree ("market_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "markets_event_idx" ON "markets" USING btree ("event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_status_start_idx" ON "events" USING btree ("status","start_time");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "events_league_idx" ON "events" USING btree ("league_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "transactions_user_created_idx" ON "transactions" USING btree ("user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "withdrawals_user_status_idx" ON "withdrawals" USING btree ("user_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "withdrawals_status_created_idx" ON "withdrawals" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deposits_user_status_idx" ON "deposits" USING btree ("user_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "deposits_status_created_idx" ON "deposits" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_created_idx" ON "audit_log" USING btree ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_tickets_user_idx" ON "support_tickets" USING btree ("user_id");
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "deposits" WHERE reference IS NOT NULL AND status <> 'rejected' GROUP BY method, upper(reference) HAVING count(*) > 1) THEN
    RAISE NOTICE 'No se creó el índice único deposits_method_reference_active_idx: hay valores duplicados que debes revisar a mano';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "deposits_method_reference_active_idx" ON "deposits" USING btree ("method","reference") WHERE reference IS NOT NULL AND status <> 'rejected';
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "deposits" WHERE tx_hash IS NOT NULL AND status <> 'rejected' GROUP BY lower(tx_hash) HAVING count(*) > 1) THEN
    RAISE NOTICE 'No se creó el índice único deposits_tx_hash_active_idx: hay valores duplicados que debes revisar a mano';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "deposits_tx_hash_active_idx" ON "deposits" USING btree ("tx_hash") WHERE tx_hash IS NOT NULL AND status <> 'rejected';
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_balance_nonneg') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_balance_nonneg" CHECK (balance >= 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_retained_balance_nonneg') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_retained_balance_nonneg" CHECK (retained_balance >= 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_payment_balances_available_nonneg') THEN
    ALTER TABLE "user_payment_balances" ADD CONSTRAINT "user_payment_balances_available_nonneg" CHECK (available_balance >= 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_payment_balances_retained_nonneg') THEN
    ALTER TABLE "user_payment_balances" ADD CONSTRAINT "user_payment_balances_retained_nonneg" CHECK (retained_balance >= 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'bets_amount_positive') THEN
    ALTER TABLE "bets" ADD CONSTRAINT "bets_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'deposits_amount_positive') THEN
    ALTER TABLE "deposits" ADD CONSTRAINT "deposits_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'withdrawals_amount_positive') THEN
    ALTER TABLE "withdrawals" ADD CONSTRAINT "withdrawals_amount_positive" CHECK (amount > 0) NOT VALID;
  END IF;
END $$;