-- Tenant-scoped durable queue. Workers claim jobs only inside an authenticated tenant transaction.
CREATE TABLE ai_business_director_jobs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  id uuid NOT NULL,
  job_type text NOT NULL CHECK (job_type ~ '^[a-z][a-z0-9_.-]{1,79}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 262144),
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','retry_wait','succeeded','dead_letter','cancelled')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  run_after timestamptz NOT NULL DEFAULT now(),
  lease_owner text,
  lease_until timestamptz,
  last_error_code text CHECK (last_error_code IS NULL OR last_error_code ~ '^[a-z][a-z0-9_.-]{0,79}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, dedupe_key),
  CHECK ((status = 'running') = (lease_owner IS NOT NULL AND lease_until IS NOT NULL)),
  CHECK ((status IN ('succeeded','dead_letter','cancelled')) = (completed_at IS NOT NULL))
);
CREATE INDEX ai_biz_jobs_claim ON ai_business_director_jobs(tenant_id, run_after, created_at)
  WHERE status IN ('pending','retry_wait');
CREATE INDEX ai_biz_jobs_expired_lease ON ai_business_director_jobs(tenant_id, lease_until)
  WHERE status = 'running';
ALTER TABLE ai_business_director_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_business_director_jobs FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON ai_business_director_jobs
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
