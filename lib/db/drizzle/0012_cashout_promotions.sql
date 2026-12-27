-- Phase 11: auditable Cash Out quotes and promotional campaigns.
CREATE TABLE cashout_quotes (
  id bigserial PRIMARY KEY,
  bet_id integer NOT NULL REFERENCES bets(id) ON DELETE RESTRICT,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  offered_amount numeric(18,2) NOT NULL CHECK (offered_amount > 0),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cashout_quotes_user_bet_created_idx ON cashout_quotes(user_id, bet_id, created_at DESC);
CREATE INDEX cashout_quotes_expiry_idx ON cashout_quotes(expires_at) WHERE consumed_at IS NULL;

ALTER TABLE financial_operations DROP CONSTRAINT IF EXISTS financial_operations_operation_type_check;
ALTER TABLE financial_operations ADD CONSTRAINT financial_operations_operation_type_check
  CHECK (operation_type IN ('deposit_credit','withdrawal_reserve','withdrawal_complete','withdrawal_release',
    'bet_reserve','bet_loss','bet_payout','bet_refund','admin_adjustment','bet_cashout'));

CREATE TABLE promotions (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  odds_boost_percent numeric(5,2) NOT NULL CHECK (odds_boost_percent > 0 AND odds_boost_percent <= 100),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  max_redemptions integer CHECK (max_redemptions IS NULL OR max_redemptions > 0),
  max_per_user integer NOT NULL DEFAULT 1 CHECK (max_per_user > 0),
  is_active boolean NOT NULL DEFAULT false,
  created_by integer REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX promotions_active_window_idx ON promotions(is_active, starts_at, ends_at);
CREATE TABLE promotion_redemptions (
  id bigserial PRIMARY KEY,
  promotion_id integer NOT NULL REFERENCES promotions(id) ON DELETE RESTRICT,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  bet_id integer REFERENCES bets(id) ON DELETE RESTRICT,
  odds_boost_percent numeric(5,2) NOT NULL CHECK (odds_boost_percent > 0 AND odds_boost_percent <= 100),
  redeemed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (promotion_id, user_id, bet_id)
);
CREATE INDEX promotion_redemptions_user_idx ON promotion_redemptions(user_id, redeemed_at DESC);
