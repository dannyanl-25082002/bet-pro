-- Betting module completion: event metadata, shareable ticket codes and a 16-sport catalogue.
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS round text,
  ADD COLUMN IF NOT EXISTS phase text,
  ADD COLUMN IF NOT EXISTS venue text,
  ADD COLUMN IF NOT EXISTS sport_details text;

CREATE TABLE IF NOT EXISTS shared_bet_tickets (
  id bigserial PRIMARY KEY,
  share_code varchar(10) NOT NULL UNIQUE,
  bet_id integer NOT NULL REFERENCES bets(id) ON DELETE CASCADE,
  owner_user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS shared_bet_tickets_bet_idx ON shared_bet_tickets(bet_id);
CREATE INDEX IF NOT EXISTS shared_bet_tickets_expiry_idx ON shared_bet_tickets(expires_at);

INSERT INTO sports (name, slug, icon, is_active)
VALUES
  ('Fútbol', 'futbol', '⚽', true),
  ('Baloncesto', 'baloncesto', '🏀', true),
  ('Tenis', 'tenis', '🎾', true),
  ('Béisbol', 'beisbol', '⚾', true),
  ('Voleibol', 'voleibol', '🏐', true),
  ('Boxeo', 'boxeo', '🥊', true),
  ('MMA', 'mma', '🥋', true),
  ('Hockey', 'hockey', '🏒', true),
  ('Rugby', 'rugby', '🏉', true),
  ('Balonmano', 'balonmano', '🤾', true),
  ('Críquet', 'criquet', '🏏', true),
  ('Tenis de mesa', 'tenis-mesa', '🏓', true),
  ('Bádminton', 'badminton', '🏸', true),
  ('Fútbol americano', 'futbol-americano', '🏈', true),
  ('Golf', 'golf', '⛳', true),
  ('Automovilismo', 'automovilismo', '🏎️', true)
ON CONFLICT (slug) DO NOTHING;
