-- Financial operation records are immutable audit evidence.
CREATE OR REPLACE FUNCTION prevent_financial_operations_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'financial_operations is append-only; % is forbidden', TG_OP
    USING ERRCODE = '55000';
END;
$$;

DROP TRIGGER IF EXISTS financial_operations_no_update_delete ON financial_operations;
CREATE TRIGGER financial_operations_no_update_delete
BEFORE UPDATE OR DELETE ON financial_operations
FOR EACH ROW EXECUTE FUNCTION prevent_financial_operations_mutation();

DROP TRIGGER IF EXISTS financial_operations_no_truncate ON financial_operations;
CREATE TRIGGER financial_operations_no_truncate
BEFORE TRUNCATE ON financial_operations
FOR EACH STATEMENT EXECUTE FUNCTION prevent_financial_operations_mutation();
