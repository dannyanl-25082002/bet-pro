CREATE TABLE IF NOT EXISTS admin_mfa_recovery_events (
  incident_id uuid PRIMARY KEY,
  target_user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  approver_1_id text NOT NULL,
  approver_2_id text NOT NULL,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_mfa_recovery_distinct_approvers CHECK (approver_1_id <> approver_2_id),
  CONSTRAINT admin_mfa_recovery_reason_length CHECK (char_length(reason) BETWEEN 20 AND 500)
);
CREATE INDEX IF NOT EXISTS admin_mfa_recovery_events_target_idx
  ON admin_mfa_recovery_events(target_user_id, created_at);

CREATE TABLE IF NOT EXISTS admin_mfa_recovery_approvals (
  id serial PRIMARY KEY,
  incident_id uuid NOT NULL REFERENCES admin_mfa_recovery_events(incident_id) ON DELETE RESTRICT,
  approver_id text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  consumed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_mfa_recovery_approvals_incident_approver_idx UNIQUE (incident_id, approver_id)
);

CREATE OR REPLACE FUNCTION prevent_admin_mfa_recovery_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'admin MFA recovery records are append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS admin_mfa_recovery_events_immutable ON admin_mfa_recovery_events;
CREATE TRIGGER admin_mfa_recovery_events_immutable
  BEFORE UPDATE OR DELETE ON admin_mfa_recovery_events
  FOR EACH ROW EXECUTE FUNCTION prevent_admin_mfa_recovery_mutation();

DROP TRIGGER IF EXISTS admin_mfa_recovery_approvals_immutable ON admin_mfa_recovery_approvals;
CREATE TRIGGER admin_mfa_recovery_approvals_immutable
  BEFORE UPDATE OR DELETE ON admin_mfa_recovery_approvals
  FOR EACH ROW EXECUTE FUNCTION prevent_admin_mfa_recovery_mutation();
