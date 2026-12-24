-- Bind financial permission policies to a concrete tenant budget.
-- Required by the dispatcher so every authorized spend reserves against a real
-- budget row in the same tenant; a numeric policy ceiling alone is not enough.
ALTER TABLE permission_policies
  ADD COLUMN budget_id uuid;

ALTER TABLE permission_policies
  ADD CONSTRAINT permission_policies_budget_fk
  FOREIGN KEY (tenant_id, budget_id)
  REFERENCES budgets(tenant_id, id)
  ON DELETE RESTRICT;

ALTER TABLE permission_policies
  ADD CONSTRAINT permission_policies_budget_required
  CHECK (budget_limit_minor IS NULL OR budget_id IS NOT NULL);

COMMENT ON COLUMN permission_policies.budget_id IS
  'Concrete tenant budget used for atomic reservation before provider execution.';
