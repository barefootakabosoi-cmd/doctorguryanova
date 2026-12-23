-- Preserve policy-level spend attribution in the immutable budget ledger.
-- This allows the repository to enforce both the tenant budget ceiling and the
-- cumulative ceiling of the exact permission policy, even when policies share a budget.

ALTER TABLE budget_reservations
  ADD COLUMN policy_id uuid NOT NULL;

ALTER TABLE budget_reservations
  ADD CONSTRAINT budget_reservations_policy_fk
  FOREIGN KEY (tenant_id, policy_id)
  REFERENCES permission_policies(tenant_id, id)
  ON DELETE RESTRICT;

ALTER TABLE budget_ledger
  ADD COLUMN policy_id uuid;

ALTER TABLE budget_ledger
  ADD CONSTRAINT budget_ledger_policy_fk
  FOREIGN KEY (tenant_id, policy_id)
  REFERENCES permission_policies(tenant_id, id)
  ON DELETE RESTRICT;

ALTER TABLE budget_ledger
  ADD CONSTRAINT budget_ledger_policy_required
  CHECK (entry_type = 'adjustment' OR policy_id IS NOT NULL);

CREATE INDEX budget_reservations_policy_active
  ON budget_reservations(tenant_id, policy_id, status);

CREATE INDEX budget_ledger_policy_spend
  ON budget_ledger(tenant_id, policy_id, entry_type)
  WHERE entry_type = 'settle';
