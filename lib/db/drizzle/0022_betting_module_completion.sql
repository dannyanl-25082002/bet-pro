-- Betting module completion: event metadata and shareable ticket codes. Existing sports catalogue is preserved.
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS round text,
  ADD COLUMN IF NOT EXISTS phase text,
  ADD COLUMN IF NOT EXISTS venue text,
  ADD COLUMN IF NOT EXISTS sport_details text;

CREATE TABLE IF NOT EXISTS shared_bet_tickets (
  id bigserial PRIMARY KEY,
  share_code varchar(16) NOT NULL UNIQUE,
  bet_id integer NOT NULL REFERENCES bets(id) ON DELETE CASCADE,
  owner_user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS shared_bet_tickets_bet_idx ON shared_bet_tickets(bet_id);
CREATE INDEX IF NOT EXISTS shared_bet_tickets_expiry_idx ON shared_bet_tickets(expires_at);

