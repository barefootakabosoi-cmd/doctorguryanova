-- PostgreSQL foundation for AI Business Director.
-- Apply with a migration role. Runtime roles must not own these tables or have BYPASSRLS.
-- Every tenant-scoped query must execute inside a transaction after:
--   SELECT set_config('app.tenant_id', '<tenant UUID>', true);
-- The third argument makes the setting transaction-local.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  display_name text NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  external_subject text NOT NULL UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tenant_memberships (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  owner_id uuid NOT NULL REFERENCES owners(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner','admin','operator','analyst','viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','invited','suspended','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, owner_id)
);

CREATE TABLE business_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE RESTRICT,
  industry text NOT NULL,
  business_model text,
  profile jsonb NOT NULL DEFAULT '{}'::jsonb,
  goals jsonb NOT NULL DEFAULT '[]'::jsonb,
  constraints jsonb NOT NULL DEFAULT '[]'::jsonb,
  currency char(3) NOT NULL,
  timezone text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE integration_instances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  display_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('connected','degraded','disconnected','reauthorization_required')),
  capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  credential_ciphertext bytea,
  credential_key_version integer,
  connected_at timestamptz,
  last_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, provider, display_name),
  CHECK ((credential_ciphertext IS NULL) = (credential_key_version IS NULL))
);

CREATE TABLE permission_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  integration_id uuid,
  capability text NOT NULL,
  resource_pattern text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  approval_mode text NOT NULL CHECK (approval_mode IN ('always','above_limit','never')),
  max_amount_minor bigint CHECK (max_amount_minor >= 0),
  approval_threshold_minor bigint CHECK (approval_threshold_minor >= 0),
  budget_limit_minor bigint CHECK (budget_limit_minor >= 0),
  currency char(3),
  valid_from timestamptz NOT NULL,
  valid_until timestamptz,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY (tenant_id, integration_id) REFERENCES integration_instances(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, created_by) REFERENCES tenant_memberships(tenant_id, owner_id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  CHECK (valid_until IS NULL OR valid_until > valid_from),
  CHECK (approval_mode <> 'above_limit' OR approval_threshold_minor IS NOT NULL),
  CHECK ((max_amount_minor IS NULL AND approval_threshold_minor IS NULL AND budget_limit_minor IS NULL AND currency IS NULL)
      OR (currency IS NOT NULL AND char_length(currency) = 3))
);

CREATE TABLE budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name text NOT NULL,
  scope text NOT NULL,
  limit_minor bigint NOT NULL CHECK (limit_minor >= 0),
  spent_minor bigint NOT NULL DEFAULT 0 CHECK (spent_minor >= 0),
  currency char(3) NOT NULL,
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  CHECK (period_end > period_start),
  CHECK (spent_minor <= limit_minor)
);

CREATE TABLE proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  title text NOT NULL,
  problem text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  recommendation text NOT NULL,
  scenarios jsonb NOT NULL DEFAULT '[]'::jsonb,
  required_capabilities jsonb NOT NULL DEFAULT '[]'::jsonb,
  success_metrics jsonb NOT NULL DEFAULT '[]'::jsonb,
  stop_conditions jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL CHECK (status IN ('draft','awaiting_approval','approved','rejected','active','completed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  proposal_id uuid,
  action_fingerprint text,
  approved_by uuid NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','rejected','revoked')),
  scope jsonb NOT NULL,
  valid_until timestamptz,
  decided_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES proposals(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, approved_by) REFERENCES tenant_memberships(tenant_id, owner_id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  CHECK (proposal_id IS NOT NULL OR action_fingerprint IS NOT NULL)
);

CREATE TABLE business_actions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  integration_id uuid NOT NULL,
  proposal_id uuid,
  capability text NOT NULL,
  resource_id text NOT NULL,
  operation text NOT NULL,
  parameters jsonb NOT NULL,
  estimated_amount_minor bigint CHECK (estimated_amount_minor >= 0),
  currency char(3),
  idempotency_key text NOT NULL,
  action_fingerprint text NOT NULL,
  requested_by text NOT NULL CHECK (requested_by IN ('ai','owner','system')),
  status text NOT NULL CHECK (status IN ('proposed','awaiting_approval','authorized','queued','running','succeeded','failed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, integration_id) REFERENCES integration_instances(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES proposals(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key),
  CHECK ((estimated_amount_minor IS NULL) = (currency IS NULL))
);

CREATE TABLE action_executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  action_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','succeeded','failed','verification_failed','cancelled')),
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
  provider_request_id text,
  result_reference text,
  safe_error_code text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, action_id) REFERENCES business_actions(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id)
);

CREATE TABLE forecasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  proposal_id uuid,
  metric_key text NOT NULL,
  baseline numeric,
  low_estimate numeric,
  expected_estimate numeric,
  high_estimate numeric,
  unit text NOT NULL,
  confidence numeric NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  assumptions jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES proposals(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id)
);

CREATE TABLE actual_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  forecast_id uuid,
  metric_key text NOT NULL,
  actual_value numeric NOT NULL,
  unit text NOT NULL,
  measured_at timestamptz NOT NULL,
  source_reference text,
  FOREIGN KEY (tenant_id, forecast_id) REFERENCES forecasts(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id)
);

CREATE TABLE memory_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  memory_type text NOT NULL CHECK (memory_type IN ('business','decision','execution','forecast','strategy','owner_preference')),
  content jsonb NOT NULL,
  source_reference text,
  confidence numeric CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  observed_at timestamptz NOT NULL,
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  actor_type text NOT NULL CHECK (actor_type IN ('owner','member','ai','system','integration')),
  actor_id text,
  event_type text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  safe_summary text NOT NULL,
  correlation_id text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX permission_policies_lookup ON permission_policies(tenant_id, integration_id, capability, enabled);
CREATE INDEX business_actions_queue ON business_actions(tenant_id, status, created_at);
CREATE INDEX action_executions_action ON action_executions(tenant_id, action_id, created_at DESC);
CREATE INDEX memory_records_lookup ON memory_records(tenant_id, memory_type, observed_at DESC);
CREATE INDEX audit_events_timeline ON audit_events(tenant_id, occurred_at DESC);

-- Enable row-level security for every tenant-owned table.
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'tenant_memberships','business_profiles','integration_instances',
    'permission_policies','budgets','proposals','approvals',
    'business_actions','action_executions','forecasts','actual_results',
    'memory_records','audit_events'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', table_name);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
      table_name
    );
  END LOOP;
END $$;

-- IMPORTANT: create separate runtime roles without BYPASSRLS/table ownership.
-- Membership authorization and setting app.tenant_id must be performed by a trusted
-- server-side auth layer; never accept an arbitrary tenant_id from a browser request.
-- Audit writes should be append-only for runtime roles (grant INSERT/SELECT, not UPDATE/DELETE).
