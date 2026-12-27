ALTER TABLE users ADD COLUMN IF NOT EXISTS age_verified_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS age_verification_status text NOT NULL DEFAULT 'pending';
UPDATE users SET age_verification_status = 'verified' WHERE age_verified_at IS NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_age_verification_status_check
  CHECK (age_verification_status IN ('pending', 'verified', 'rejected'));

CREATE TABLE responsible_gaming_controls (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  daily_loss_limit numeric(18,2) CHECK (daily_loss_limit IS NULL OR daily_loss_limit > 0),
  weekly_loss_limit numeric(18,2) CHECK (weekly_loss_limit IS NULL OR weekly_loss_limit > 0),
  monthly_loss_limit numeric(18,2) CHECK (monthly_loss_limit IS NULL OR monthly_loss_limit > 0),
  daily_deposit_limit numeric(18,2) CHECK (daily_deposit_limit IS NULL OR daily_deposit_limit > 0),
  weekly_deposit_limit numeric(18,2) CHECK (weekly_deposit_limit IS NULL OR weekly_deposit_limit > 0),
  monthly_deposit_limit numeric(18,2) CHECK (monthly_deposit_limit IS NULL OR monthly_deposit_limit > 0),
  cool_off_until timestamptz,
  self_excluded_until timestamptz,
  self_exclusion_permanent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT self_exclusion_permanent OR self_excluded_until IS NULL)
);
CREATE INDEX responsible_gaming_controls_exclusion_idx
  ON responsible_gaming_controls(self_excluded_until) WHERE self_excluded_until IS NOT NULL;

CREATE TABLE responsible_gaming_audit (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_user_id integer REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (action IN ('limits_updated','cool_off_started','self_exclusion_started','self_exclusion_extended','admin_review')),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX responsible_gaming_audit_user_created_idx
  ON responsible_gaming_audit(user_id, created_at DESC);

CREATE FUNCTION prevent_responsible_gaming_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'responsible_gaming_audit is append-only' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER responsible_gaming_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON responsible_gaming_audit
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_responsible_gaming_audit_mutation();

-- Enforce self-exclusion, cooling-off and loss limits at the database boundary.
-- Locking the account row serializes concurrent bets even if they originate from different API instances.
CREATE FUNCTION enforce_responsible_gaming_bet() RETURNS trigger AS $$
DECLARE
  control responsible_gaming_controls%ROWTYPE;
  excluded_until timestamptz;
  daily_losses numeric(18,2);
  weekly_losses numeric(18,2);
  monthly_losses numeric(18,2);
BEGIN
  PERFORM 1 FROM users WHERE id = NEW.user_id FOR UPDATE;
  SELECT self_excluded_until INTO excluded_until FROM users WHERE id = NEW.user_id;
  SELECT * INTO control FROM responsible_gaming_controls WHERE user_id = NEW.user_id;
  IF excluded_until IS NOT NULL AND excluded_until > now() THEN
    RAISE EXCEPTION 'RESPONSIBLE_GAMING_SELF_EXCLUDED' USING ERRCODE = 'P0001';
  END IF;
  IF FOUND THEN
    IF control.self_exclusion_permanent OR (control.self_excluded_until IS NOT NULL AND control.self_excluded_until > now()) THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_SELF_EXCLUDED' USING ERRCODE = 'P0001';
    END IF;
    IF control.cool_off_until IS NOT NULL AND control.cool_off_until > now() THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_COOL_OFF' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(SUM(amount),0) INTO daily_losses FROM bets
      WHERE user_id = NEW.user_id AND status IN ('lost','pending') AND created_at >= date_trunc('day', now());
    SELECT COALESCE(SUM(amount),0) INTO weekly_losses FROM bets
      WHERE user_id = NEW.user_id AND status IN ('lost','pending') AND created_at >= date_trunc('week', now());
    SELECT COALESCE(SUM(amount),0) INTO monthly_losses FROM bets
      WHERE user_id = NEW.user_id AND status IN ('lost','pending') AND created_at >= date_trunc('month', now());
    IF control.daily_loss_limit IS NOT NULL AND daily_losses + NEW.amount > control.daily_loss_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_DAILY_LOSS_LIMIT' USING ERRCODE = 'P0001';
    END IF;
    IF control.weekly_loss_limit IS NOT NULL AND weekly_losses + NEW.amount > control.weekly_loss_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_WEEKLY_LOSS_LIMIT' USING ERRCODE = 'P0001';
    END IF;
    IF control.monthly_loss_limit IS NOT NULL AND monthly_losses + NEW.amount > control.monthly_loss_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_MONTHLY_LOSS_LIMIT' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER bets_responsible_gaming_guard
  BEFORE INSERT ON bets FOR EACH ROW EXECUTE FUNCTION enforce_responsible_gaming_bet();

CREATE FUNCTION enforce_responsible_gaming_deposit() RETURNS trigger AS $$
DECLARE
  control responsible_gaming_controls%ROWTYPE;
  daily_total numeric(18,2);
  weekly_total numeric(18,2);
  monthly_total numeric(18,2);
  legacy_excluded_until timestamptz;
BEGIN
  PERFORM 1 FROM users WHERE id = NEW.user_id FOR UPDATE;
  SELECT self_excluded_until INTO legacy_excluded_until FROM users WHERE id = NEW.user_id;
  IF legacy_excluded_until IS NOT NULL AND legacy_excluded_until > now() THEN
    RAISE EXCEPTION 'RESPONSIBLE_GAMING_SELF_EXCLUDED' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO control FROM responsible_gaming_controls WHERE user_id = NEW.user_id;
  IF FOUND THEN
    IF control.self_exclusion_permanent OR (control.self_excluded_until IS NOT NULL AND control.self_excluded_until > now())
      OR (control.cool_off_until IS NOT NULL AND control.cool_off_until > now()) THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_ACCOUNT_RESTRICTED' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(SUM(amount),0) INTO daily_total FROM deposits
      WHERE user_id = NEW.user_id AND status IN ('pending','approved') AND created_at >= date_trunc('day', now());
    SELECT COALESCE(SUM(amount),0) INTO weekly_total FROM deposits
      WHERE user_id = NEW.user_id AND status IN ('pending','approved') AND created_at >= date_trunc('week', now());
    SELECT COALESCE(SUM(amount),0) INTO monthly_total FROM deposits
      WHERE user_id = NEW.user_id AND status IN ('pending','approved') AND created_at >= date_trunc('month', now());
    IF control.daily_deposit_limit IS NOT NULL AND daily_total + NEW.amount > control.daily_deposit_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_DAILY_DEPOSIT_LIMIT' USING ERRCODE = 'P0001';
    END IF;
    IF control.weekly_deposit_limit IS NOT NULL AND weekly_total + NEW.amount > control.weekly_deposit_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_WEEKLY_DEPOSIT_LIMIT' USING ERRCODE = 'P0001';
    END IF;
    IF control.monthly_deposit_limit IS NOT NULL AND monthly_total + NEW.amount > control.monthly_deposit_limit THEN
      RAISE EXCEPTION 'RESPONSIBLE_GAMING_MONTHLY_DEPOSIT_LIMIT' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER deposits_responsible_gaming_guard
  BEFORE INSERT ON deposits FOR EACH ROW EXECUTE FUNCTION enforce_responsible_gaming_deposit();
