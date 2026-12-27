-- Phase 11: allow Cash Out to use the shared financial idempotency registry.
-- Migration 0007 originally allowed only bets and withdrawals. Keep the historical
-- migration immutable and widen the constraint for existing databases here.
ALTER TABLE financial_request_idempotency
  DROP CONSTRAINT IF EXISTS financial_request_idempotency_request_type_check;

ALTER TABLE financial_request_idempotency
  ADD CONSTRAINT financial_request_idempotency_request_type_check
  CHECK (request_type IN ('bet', 'withdrawal', 'cashout'));
