CREATE TABLE IF NOT EXISTS financial_operations (
  id bigserial PRIMARY KEY,
  idempotency_key text NOT NULL UNIQUE,
  operation_type text NOT NULL CHECK (operation_type IN ('deposit_credit','withdrawal_reserve','withdrawal_complete','withdrawal_release','bet_reserve','bet_loss','bet_payout','bet_refund','admin_adjustment')),
  user_id integer NOT NULL REFERENCES users(id),
  reference_type text NOT NULL,
  reference_id bigint NOT NULL,
  amount numeric(18,2) NOT NULL CHECK (amount <> 0),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS financial_operations_user_created_idx ON financial_operations(user_id, created_at);
CREATE INDEX IF NOT EXISTS financial_operations_reference_idx ON financial_operations(reference_type, reference_id);
