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

-- Idempotency records are evidence that a financial request was already applied.
CREATE OR REPLACE FUNCTION prevent_financial_request_idempotency_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'financial_request_idempotency is append-only; % is forbidden', TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS financial_request_idempotency_no_update_delete ON financial_request_idempotency;
CREATE TRIGGER financial_request_idempotency_no_update_delete
BEFORE UPDATE OR DELETE ON financial_request_idempotency
FOR EACH ROW EXECUTE FUNCTION prevent_financial_request_idempotency_mutation();

DROP TRIGGER IF EXISTS financial_request_idempotency_no_truncate ON financial_request_idempotency;
CREATE TRIGGER financial_request_idempotency_no_truncate
BEFORE TRUNCATE ON financial_request_idempotency
FOR EACH STATEMENT EXECUTE FUNCTION prevent_financial_request_idempotency_mutation();
