-- Curated daily accumulator. It is a presentation preset only; bets still pass through
-- the existing betslip validation, odds revalidation and funds transaction.
CREATE TABLE IF NOT EXISTS daily_combos (
  id bigserial PRIMARY KEY,
  combo_date date NOT NULL UNIQUE,
  title varchar(120) NOT NULL,
  description varchar(500) NOT NULL DEFAULT '',
  status varchar(16) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published','archived')),
  created_by integer REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS daily_combo_items (
  id bigserial PRIMARY KEY,
  combo_id bigint NOT NULL REFERENCES daily_combos(id) ON DELETE CASCADE,
  event_id integer NOT NULL REFERENCES events(id),
  market_id integer NOT NULL REFERENCES markets(id),
  odds_id integer NOT NULL REFERENCES odds(id),
  sort_order integer NOT NULL,
  event_name varchar(240) NOT NULL,
  market_name varchar(160) NOT NULL,
  odds_label varchar(160) NOT NULL,
  odds_value numeric(8,2) NOT NULL CHECK (odds_value >= 1.01),
  UNIQUE(combo_id, sort_order),
  UNIQUE(combo_id, odds_id)
);
CREATE INDEX IF NOT EXISTS daily_combos_status_date_idx ON daily_combos(status, combo_date);
CREATE INDEX IF NOT EXISTS daily_combo_items_combo_idx ON daily_combo_items(combo_id, sort_order);
