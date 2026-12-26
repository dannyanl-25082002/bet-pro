CREATE TABLE IF NOT EXISTS bet_settlement_audit (
  id bigserial PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  action text NOT NULL CHECK (action IN ('event_settled','event_cancelled','selection_resolved','bet_manually_settled')),
  entity_type text NOT NULL CHECK (entity_type IN ('event','selection','bet')),
  entity_id integer NOT NULL,
  event_id integer REFERENCES events(id),
  bet_id integer REFERENCES bets(id),
  selection_id integer REFERENCES bet_selections(id),
  user_id integer REFERENCES users(id),
  performed_by integer NOT NULL REFERENCES users(id),
  outcome text,
  home_score integer CHECK (home_score IS NULL OR home_score >= 0),
  away_score integer CHECK (away_score IS NULL OR away_score >= 0),
  notes text NOT NULL DEFAULT '',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bet_settlement_audit_event_created_idx ON bet_settlement_audit(event_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bet_settlement_audit_bet_created_idx ON bet_settlement_audit(bet_id, created_at DESC);
CREATE INDEX IF NOT EXISTS bet_settlement_audit_created_idx ON bet_settlement_audit(created_at DESC);

CREATE OR REPLACE FUNCTION prevent_bet_settlement_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'bet_settlement_audit is append-only; % is forbidden', TG_OP USING ERRCODE = '55000';
END;
$$;
DROP TRIGGER IF EXISTS bet_settlement_audit_no_update_delete ON bet_settlement_audit;
CREATE TRIGGER bet_settlement_audit_no_update_delete BEFORE UPDATE OR DELETE ON bet_settlement_audit
FOR EACH ROW EXECUTE FUNCTION prevent_bet_settlement_audit_mutation();
DROP TRIGGER IF EXISTS bet_settlement_audit_no_truncate ON bet_settlement_audit;
CREATE TRIGGER bet_settlement_audit_no_truncate BEFORE TRUNCATE ON bet_settlement_audit
FOR EACH STATEMENT EXECUTE FUNCTION prevent_bet_settlement_audit_mutation();
