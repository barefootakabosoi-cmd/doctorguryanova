-- Durable, tenant-isolated opportunity lifecycle and auditable forecast evidence.
CREATE TABLE business_opportunities (
  id uuid NOT NULL,
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  category text NOT NULL CHECK (category IN (
    'growth','revenue_leakage','cost_reduction','retention','capacity',
    'compliance','customer_experience','data_quality','other'
  )),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  detected_at timestamptz NOT NULL,
  review_by timestamptz,
  status text NOT NULL CHECK (status IN ('observed','validated','proposed','dismissed','resolved','expired')),
  assessment jsonb NOT NULL CHECK (jsonb_typeof(assessment) = 'object'),
  affected_metric_keys jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(affected_metric_keys) = 'array'),
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(evidence) = 'array'),
  assumptions jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(assumptions) = 'array'),
  risks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(risks) = 'array'),
  suggested_next_step text NOT NULL CHECK (length(trim(suggested_next_step)) > 0),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  CHECK (review_by IS NULL OR review_by >= detected_at)
);

CREATE INDEX business_opportunities_tenant_status
  ON business_opportunities(tenant_id, status, detected_at DESC);

ALTER TABLE forecasts
  ADD COLUMN issued_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN horizon_ends_at timestamptz,
  ADD COLUMN evidence_references jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(evidence_references) = 'array');
UPDATE forecasts
SET horizon_ends_at = created_at + interval '30 days'
WHERE horizon_ends_at IS NULL;
ALTER TABLE forecasts ALTER COLUMN horizon_ends_at SET NOT NULL;
ALTER TABLE forecasts
  ADD CONSTRAINT forecasts_valid_horizon CHECK (horizon_ends_at > issued_at),
  ADD CONSTRAINT forecasts_evidence_required CHECK (jsonb_array_length(evidence_references) > 0),
  ADD CONSTRAINT forecasts_assumptions_required CHECK (jsonb_array_length(assumptions) > 0);

CREATE INDEX forecasts_tenant_horizon
  ON forecasts(tenant_id, horizon_ends_at, created_at DESC);
CREATE INDEX actual_results_tenant_forecast
  ON actual_results(tenant_id, forecast_id, measured_at DESC);

ALTER TABLE business_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_opportunities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_opportunities
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Runtime roles may create and transition opportunities but may not delete them.
