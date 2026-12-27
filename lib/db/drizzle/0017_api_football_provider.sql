-- Stable provider IDs make API-Football imports idempotent without changing existing internal IDs.
ALTER TABLE sports ADD COLUMN IF NOT EXISTS external_id integer;
ALTER TABLE leagues ADD COLUMN IF NOT EXISTS external_id integer;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS external_id integer;
ALTER TABLE events ADD COLUMN IF NOT EXISTS external_id integer;

CREATE UNIQUE INDEX IF NOT EXISTS sports_external_id_unique ON sports(external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS leagues_external_id_unique ON leagues(external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS teams_external_id_unique ON teams(external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS events_external_id_unique ON events(external_id) WHERE external_id IS NOT NULL;
