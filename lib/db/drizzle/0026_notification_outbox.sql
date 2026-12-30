CREATE TABLE IF NOT EXISTS notification_outbox (
  id bigserial PRIMARY KEY,
  dedupe_key text NOT NULL,
  user_id integer NOT NULL REFERENCES users(id),
  type notification_type NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamp NOT NULL DEFAULT now(),
  locked_until timestamp,
  delivered_at timestamp,
  failed_at timestamp,
  last_error text,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT notification_outbox_dedupe_key_unique UNIQUE (dedupe_key),
  CONSTRAINT notification_outbox_attempts_check CHECK (attempts >= 0),
  CONSTRAINT notification_outbox_terminal_state_check
    CHECK (NOT (delivered_at IS NOT NULL AND failed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS notification_outbox_pending_idx
  ON notification_outbox (available_at, created_at)
  WHERE delivered_at IS NULL AND failed_at IS NULL;
