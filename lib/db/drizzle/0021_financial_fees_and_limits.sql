-- Snapshot fee rules per request. Existing requests retain their historical gross amount.
ALTER TABLE deposits
  ADD COLUMN IF NOT EXISTS fee_percent numeric(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_amount numeric(18,2);

UPDATE deposits SET net_amount = amount WHERE net_amount IS NULL;
ALTER TABLE deposits ALTER COLUMN net_amount SET NOT NULL;
ALTER TABLE deposits ALTER COLUMN net_amount SET DEFAULT 0;

ALTER TABLE withdrawals
  ADD COLUMN IF NOT EXISTS fee_percent numeric(7,4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_amount numeric(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_amount numeric(18,2);

UPDATE withdrawals SET net_amount = amount WHERE net_amount IS NULL;
ALTER TABLE withdrawals ALTER COLUMN net_amount SET NOT NULL;
ALTER TABLE withdrawals ALTER COLUMN net_amount SET DEFAULT 0;
