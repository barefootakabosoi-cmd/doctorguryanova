-- Tenant-scoped, auditable lifecycle for provider connections.
-- This table deliberately does not FK to integration_instances: a pending
-- authorization request must exist before a provider connection is established.

CREATE TABLE integration_connection_lifecycle (
  integration_id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  state text NOT NULL CHECK (state IN (
    'catalog_only','awaiting_owner_approval','authorization_pending',
    'connected','degraded','reauthorization_required','disconnected','unsupported'
  )),
  requested_capabilities jsonb NOT NULL CHECK (jsonb_typeof(requested_capabilities) = 'array'),
  requested_scopes jsonb NOT NULL CHECK (jsonb_typeof(requested_scopes) = 'array'),
  granted_scopes jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(granted_scopes) = 'array'),
  owner_approved_at timestamptz,
  authorization_started_at timestamptz,
  connected_at timestamptz,
  last_successful_check_at timestamptz,
  last_failed_check_at timestamptz,
  credential_expires_at timestamptz,
  last_safe_error_code text CHECK (last_safe_error_code IS NULL OR last_safe_error_code ~ '^[a-z0-9_.-]{1,64}$'),
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (tenant_id, integration_id),
  CHECK (requested_scopes @> granted_scopes),
  CHECK (state <> 'connected' OR requested_scopes = granted_scopes),
  CHECK (state <> 'authorization_pending' OR (owner_approved_at IS NOT NULL AND authorization_started_at IS NOT NULL)),
  CHECK (state <> 'connected' OR connected_at IS NOT NULL)
);

CREATE INDEX integration_lifecycle_tenant_state
  ON integration_connection_lifecycle(tenant_id, state, updated_at DESC);

ALTER TABLE integration_connection_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE integration_connection_lifecycle FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON integration_connection_lifecycle
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Runtime roles should receive SELECT/INSERT/UPDATE only; no DELETE.
