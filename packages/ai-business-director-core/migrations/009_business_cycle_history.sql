-- Durable tenant-isolated business cycle snapshots and append-only timeline.
CREATE TABLE business_cycle_runs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  state text NOT NULL CHECK (state IN (
    'no_opportunities','no_viable_strategy','awaiting_owner_approval',
    'blocked','simulated','simulation_verification_failed'
  )),
  generated_at timestamptz NOT NULL,
  completed_at timestamptz NOT NULL,
  proposal_id uuid,
  selected_candidate_id text,
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, proposal_id) REFERENCES proposals(tenant_id, id) ON DELETE RESTRICT,
  CHECK (completed_at >= generated_at),
  CHECK (octet_length(report::text) <= 1048576)
);
CREATE INDEX business_cycle_runs_tenant_recent
  ON business_cycle_runs(tenant_id, generated_at DESC, id DESC);

CREATE TABLE business_cycle_run_events (
  tenant_id uuid NOT NULL,
  run_id uuid NOT NULL,
  id uuid NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  event text NOT NULL CHECK (length(trim(event)) > 0),
  entity_id text NOT NULL,
  safe_summary text NOT NULL CHECK (length(trim(safe_summary)) > 0),
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, run_id, sequence),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES business_cycle_runs(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX business_cycle_run_events_recent
  ON business_cycle_run_events(tenant_id, run_id, sequence);

ALTER TABLE business_cycle_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_cycle_runs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_cycle_runs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE business_cycle_run_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_cycle_run_events FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_cycle_run_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Runtime may create/read cycle history; events are append-only.

CREATE FUNCTION reject_business_cycle_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'business cycle history is append-only' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER business_cycle_runs_immutable
  BEFORE UPDATE OR DELETE ON business_cycle_runs
  FOR EACH ROW EXECUTE FUNCTION reject_business_cycle_history_mutation();
CREATE TRIGGER business_cycle_run_events_immutable
  BEFORE UPDATE OR DELETE ON business_cycle_run_events
  FOR EACH ROW EXECUTE FUNCTION reject_business_cycle_history_mutation();
