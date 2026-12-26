CREATE TABLE IF NOT EXISTS financial_request_idempotency (
  idempotency_key text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id),
  request_type text NOT NULL CHECK (request_type IN ('bet', 'withdrawal')),
  fingerprint char(64) NOT NULL,
  resource_id bigint NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financial_request_idempotency_user_created_idx
  ON financial_request_idempotency(user_id, created_at);
