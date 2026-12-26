CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  key_hash text PRIMARY KEY CHECK (length(key_hash) = 64),
  hit_count integer NOT NULL CHECK (hit_count > 0),
  reset_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_buckets_reset_at_idx ON rate_limit_buckets(reset_at);
