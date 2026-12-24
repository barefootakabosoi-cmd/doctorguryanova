-- Transactional budget reservations and append-only financial/audit records.
-- Apply only after 001_initial_tenant_schema.sql in an isolated validation database.
-- The application must reserve budget and create the corresponding ledger entry
-- in one transaction, locking the budget row (SELECT ... FOR UPDATE).

CREATE TABLE budget_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  action_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL CHECK (char_length(currency) = 3),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved','settled','released','expired')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, budget_id) REFERENCES budgets(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, action_id) REFERENCES business_actions(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX budget_reservations_active
  ON budget_reservations(tenant_id, budget_id, status, expires_at);

CREATE TABLE budget_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  budget_id uuid NOT NULL,
  reservation_id uuid,
  action_id uuid,
  entry_type text NOT NULL CHECK (entry_type IN ('reserve','settle','release','adjustment')),
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  currency char(3) NOT NULL CHECK (char_length(currency) = 3),
  idempotency_key text NOT NULL,
  safe_description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, budget_id) REFERENCES budgets(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, reservation_id) REFERENCES budget_reservations(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, action_id) REFERENCES business_actions(tenant_id, id) ON DELETE RESTRICT,
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);

CREATE INDEX budget_ledger_timeline
  ON budget_ledger(tenant_id, budget_id, created_at DESC);

-- Tenant rows are visible only inside their authenticated tenant context.
-- Tenant provisioning must use a trusted server-side bootstrap path.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tenants
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE budget_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_reservations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON budget_reservations
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

ALTER TABLE budget_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON budget_ledger
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- Runtime roles should receive INSERT/SELECT only on the ledger and audit tables.
-- Triggers provide a second line of defence against accidental mutation.
CREATE OR REPLACE FUNCTION reject_immutable_record_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'immutable record: % cannot be changed', TG_TABLE_NAME
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER budget_ledger_immutable
  BEFORE UPDATE OR DELETE ON budget_ledger
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();

CREATE TRIGGER audit_events_immutable
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_record_mutation();

-- Reservation state transitions must be performed by a trusted transactional
-- service that also appends a ledger event and updates the budget aggregate.
-- Do not expose direct reservation writes to browser clients.
