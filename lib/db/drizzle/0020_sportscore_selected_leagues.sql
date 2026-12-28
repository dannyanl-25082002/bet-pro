ALTER TABLE leagues
  ADD COLUMN IF NOT EXISTS sportscore_selected boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS leagues_sportscore_selected_idx
  ON leagues (sport_id, sportscore_selected)
  WHERE sportscore_selected = true;
