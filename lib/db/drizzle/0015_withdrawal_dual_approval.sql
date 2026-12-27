-- Phase 12: record distinct first and second approvers for withdrawals.
ALTER TABLE withdrawals
  ADD COLUMN reviewed_by integer REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN second_approved_by integer REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN second_approval_required boolean NOT NULL DEFAULT false;

ALTER TABLE withdrawals
  ADD CONSTRAINT withdrawals_distinct_approvers_check
  CHECK (second_approved_by IS NULL OR reviewed_by IS NULL OR second_approved_by <> reviewed_by);
