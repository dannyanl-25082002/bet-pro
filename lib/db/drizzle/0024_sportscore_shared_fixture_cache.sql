-- Shared SportScore fixture cache. One row per sport is serialized with SELECT FOR UPDATE.
-- Cache payloads are informational only and never participate in odds or settlement.
CREATE TABLE IF NOT EXISTS sportscore_fixture_cache (
  sport text PRIMARY KEY CHECK (sport IN ('football', 'basketball', 'tennis')),
  today_key text NOT NULL,
  tomorrow_key text NOT NULL,
  today_expires_at timestamptz NOT NULL,
  tomorrow_expires_at timestamptz NOT NULL,
  cached_at timestamptz NOT NULL,
  today_matches jsonb NOT NULL DEFAULT '[]'::jsonb,
  tomorrow_matches jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
