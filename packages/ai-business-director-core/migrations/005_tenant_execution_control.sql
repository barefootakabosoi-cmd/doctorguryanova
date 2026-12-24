-- Tenant-wide emergency execution control.
-- Missing row is intentionally interpreted as disabled by the runtime adapter.
-- Provisioning/enabling is a trusted owner-authorized operation, never a browser boolean.

CREATE TABLE tenant_execution_controls (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE RESTRICT,
  execution_enabled boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, updated_by)
    REFERENCES tenant_memberships(tenant_id, owner_id)
    ON DELETE RESTRICT
);

ALTER TABLE tenant_execution_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_execution_controls FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenant_execution_controls
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

COMMENT ON TABLE tenant_execution_controls IS
  'Tenant-wide emergency execution switch. No row means execution is disabled.';
