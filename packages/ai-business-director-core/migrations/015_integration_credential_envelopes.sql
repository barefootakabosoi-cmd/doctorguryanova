-- Encrypted provider credential envelopes only. Plaintext secrets never enter PostgreSQL.
-- Access is intentionally not granted to the existing read-only runtime role.
CREATE TABLE integration_credential_envelopes (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider ~ '^[A-Za-z0-9._-]{2,64}$'),
  purpose text NOT NULL CHECK (purpose IN ('oauth_tokens', 'pkce_verifier', 'provider_api_key')),
  envelope jsonb NOT NULL CHECK (
    jsonb_typeof(envelope) = 'object'
    AND envelope ?& ARRAY['version','algorithm','aadVersion','keyId','iv','ciphertext']
    AND envelope->>'version' = '1'
    AND envelope->>'algorithm' = 'A256GCM'
    AND envelope->>'aadVersion' = '1'
    AND length(envelope->>'iv') BETWEEN 16 AND 32
    AND length(envelope->>'ciphertext') BETWEEN 24 AND 90000
    AND length(envelope->>'keyId') BETWEEN 1 AND 64
  ),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, integration_id, provider, purpose)
);

CREATE INDEX integration_credential_envelopes_expiry
  ON integration_credential_envelopes(expires_at)
  WHERE purpose = 'pkce_verifier' AND expires_at IS NOT NULL;

ALTER TABLE integration_credential_envelopes ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_credential_envelopes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON integration_credential_envelopes
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Deliberately no GRANT to ai_bd_runtime_readonly_prod or application roles here.
-- Provision a separate server-only credential-writer role after reviewing the
-- deployment's role graph; it must be usable only inside a tenant-scoped UoW.
