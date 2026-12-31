CREATE TABLE IF NOT EXISTS background_worker_heartbeats (
  worker_id text NOT NULL,
  task text NOT NULL,
  status text NOT NULL CHECK (status IN ('starting', 'healthy', 'degraded', 'stopped')),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  PRIMARY KEY (worker_id, task)
);
CREATE INDEX IF NOT EXISTS background_worker_heartbeats_last_seen_idx
  ON background_worker_heartbeats (task, last_seen_at DESC);
