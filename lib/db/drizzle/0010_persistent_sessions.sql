CREATE TABLE auth_sessions (
  id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revocation_reason text,
  CONSTRAINT auth_sessions_expiry_after_creation CHECK (expires_at > created_at AND absolute_expires_at >= expires_at)
);
CREATE INDEX auth_sessions_user_id_idx ON auth_sessions(user_id);
CREATE INDEX auth_sessions_expires_at_idx ON auth_sessions(expires_at);

CREATE TABLE auth_refresh_tokens (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  replaced_by uuid,
  CONSTRAINT auth_refresh_tokens_expiry_after_issue CHECK (expires_at > issued_at),
  CONSTRAINT auth_refresh_tokens_consumed_replacement CHECK ((consumed_at IS NULL) = (replaced_by IS NULL))
);
CREATE INDEX auth_refresh_tokens_session_id_idx ON auth_refresh_tokens(session_id);

CREATE TABLE auth_session_audit (
  id bigserial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  session_id uuid,
  action text NOT NULL CHECK (action IN ('created', 'refreshed', 'revoked', 'reuse_detected', 'revoked_all', 'password_changed')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX auth_session_audit_user_id_idx ON auth_session_audit(user_id, created_at);
CREATE INDEX auth_session_audit_session_id_idx ON auth_session_audit(session_id, created_at);

CREATE FUNCTION prevent_auth_session_audit_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'auth_session_audit is append-only' USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER auth_session_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON auth_session_audit
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_auth_session_audit_mutation();
