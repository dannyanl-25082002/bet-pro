-- Store provider credentials separately from provider metadata.
-- AES-256-GCM ciphertext only; the encryption key remains in the API runtime environment.
CREATE TABLE IF NOT EXISTS sports_provider_secrets (
  provider_id integer PRIMARY KEY REFERENCES sports_providers(id) ON DELETE CASCADE,
  ciphertext text NOT NULL,
  nonce text NOT NULL,
  auth_tag text NOT NULL,
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version > 0),
  auth_header_name text NOT NULL DEFAULT 'Authorization',
  auth_prefix text NOT NULL DEFAULT 'Bearer ',
  updated_by integer NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
