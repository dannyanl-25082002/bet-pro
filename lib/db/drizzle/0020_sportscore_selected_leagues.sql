ALTER TABLE leagues
  ADD COLUMN IF NOT EXISTS sportscore_selected boolean NOT NULL DEFAULT false;
