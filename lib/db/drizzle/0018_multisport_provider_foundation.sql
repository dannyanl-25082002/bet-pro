-- Provider-neutral sports data foundation.
-- Existing sports, leagues, teams, events, markets, odds and bets are untouched.
CREATE TABLE IF NOT EXISTS sports_providers (
  id serial PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  base_url text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  supports_live boolean NOT NULL DEFAULT false,
  min_poll_interval_seconds integer NOT NULL DEFAULT 60,
  commercial_status text NOT NULL DEFAULT 'unverified',
  terms_url text,
  attribution_text text,
  attribution_url text,
  notes text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT sports_providers_commercial_status_check
    CHECK (commercial_status IN ('unverified', 'approved', 'restricted', 'rejected')),
  CONSTRAINT sports_providers_poll_interval_check
    CHECK (min_poll_interval_seconds >= 15),
  CONSTRAINT sports_providers_enabled_authorization_check
    CHECK (
      NOT enabled OR (
        commercial_status = 'approved'
        AND terms_url IS NOT NULL
        AND length(trim(terms_url)) > 0
      )
    )
);

CREATE TABLE IF NOT EXISTS provider_entity_mappings (
  id serial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES sports_providers(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  internal_id integer NOT NULL,
  external_id text NOT NULL,
  external_parent_id text,
  external_name text,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT provider_entity_mappings_type_check
    CHECK (entity_type IN ('sport', 'competition', 'team', 'player', 'event', 'participant'))
);
CREATE UNIQUE INDEX IF NOT EXISTS provider_entity_mappings_external_unique
  ON provider_entity_mappings(provider_id, entity_type, external_id);
CREATE INDEX IF NOT EXISTS provider_entity_mappings_internal_idx
  ON provider_entity_mappings(entity_type, internal_id);

CREATE TABLE IF NOT EXISTS provider_sync_runs (
  id serial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES sports_providers(id) ON DELETE CASCADE,
  sport_id integer REFERENCES sports(id) ON DELETE SET NULL,
  status text NOT NULL,
  started_at timestamp NOT NULL DEFAULT now(),
  finished_at timestamp,
  fetched_count integer NOT NULL DEFAULT 0,
  inserted_count integer NOT NULL DEFAULT 0,
  updated_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  error_code text,
  message text,
  CONSTRAINT provider_sync_runs_status_check
    CHECK (status IN ('running', 'success', 'partial', 'failed', 'skipped'))
);
CREATE INDEX IF NOT EXISTS provider_sync_runs_provider_idx
  ON provider_sync_runs(provider_id, started_at);
CREATE INDEX IF NOT EXISTS provider_sync_runs_sport_idx
  ON provider_sync_runs(sport_id, started_at);

CREATE TABLE IF NOT EXISTS provider_sync_state (
  id serial PRIMARY KEY,
  provider_id integer NOT NULL REFERENCES sports_providers(id) ON DELETE CASCADE,
  sport_id integer REFERENCES sports(id) ON DELETE CASCADE,
  state_key text NOT NULL,
  state_value text NOT NULL,
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS provider_sync_state_unique
  ON provider_sync_state(provider_id, COALESCE(sport_id, 0), state_key);

-- Add requested sports only when absent. Existing names, icons and active flags stay untouched.
INSERT INTO sports (name, slug, icon, is_active)
VALUES
  ('Fútbol', 'futbol', '⚽', true),
  ('Baloncesto', 'baloncesto', '🏀', true),
  ('Tenis', 'tenis', '🎾', true),
  ('Béisbol', 'beisbol', '⚾', true),
  ('Voleibol', 'voleibol', '🏐', true),
  ('MMA / Boxeo', 'mma-boxeo', '🥊', true)
ON CONFLICT (slug) DO NOTHING;
