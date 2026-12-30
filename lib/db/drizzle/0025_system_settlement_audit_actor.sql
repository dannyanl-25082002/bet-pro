ALTER TABLE bet_settlement_audit
  ALTER COLUMN performed_by DROP NOT NULL;

ALTER TABLE bet_settlement_audit
  DROP CONSTRAINT IF EXISTS bet_settlement_audit_action_check;

ALTER TABLE bet_settlement_audit
  ADD CONSTRAINT bet_settlement_audit_action_check
  CHECK (action IN ('event_settled','event_cancelled','selection_resolved','bet_manually_settled','provider_result_review'));
