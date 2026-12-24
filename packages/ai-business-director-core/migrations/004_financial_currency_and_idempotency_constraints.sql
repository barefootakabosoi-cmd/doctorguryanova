-- Enforce financial currency and action-idempotency relationships in PostgreSQL.
-- Apply after 003_policy_budget_binding.sql in an isolated validation database.
-- No production database is modified by this migration.

-- A tenant budget's currency is part of its identity for financial references.
ALTER TABLE budgets
  ADD CONSTRAINT budgets_tenant_id_id_currency_key UNIQUE (tenant_id, id, currency);

-- A financial policy must use the exact currency of its bound budget.
ALTER TABLE permission_policies
  DROP CONSTRAINT permission_policies_budget_fk;

ALTER TABLE permission_policies
  ADD CONSTRAINT permission_policies_budget_currency_fk
  FOREIGN KEY (tenant_id, budget_id, currency)
  REFERENCES budgets(tenant_id, id, currency)
  ON DELETE RESTRICT;

ALTER TABLE permission_policies
  DROP CONSTRAINT permission_policies_budget_required;

ALTER TABLE permission_policies
  ADD CONSTRAINT permission_policies_budget_required
  CHECK (
    budget_limit_minor IS NULL
    OR (budget_id IS NOT NULL AND currency IS NOT NULL)
  );

-- Reservations must match both the budget currency and the action's own
-- idempotency key. This prevents a repository bug from reserving against a
-- different currency or disguising a second execution under a new key.
ALTER TABLE business_actions
  ADD CONSTRAINT business_actions_tenant_action_idempotency_key
  UNIQUE (tenant_id, id, idempotency_key);

ALTER TABLE budget_reservations
  DROP CONSTRAINT budget_reservations_tenant_id_budget_id_fkey;

ALTER TABLE budget_reservations
  ADD CONSTRAINT budget_reservations_budget_currency_fk
  FOREIGN KEY (tenant_id, budget_id, currency)
  REFERENCES budgets(tenant_id, id, currency)
  ON DELETE RESTRICT;

ALTER TABLE budget_reservations
  DROP CONSTRAINT budget_reservations_tenant_id_action_id_fkey;

ALTER TABLE budget_reservations
  ADD CONSTRAINT budget_reservations_action_idempotency_fk
  FOREIGN KEY (tenant_id, action_id, idempotency_key)
  REFERENCES business_actions(tenant_id, id, idempotency_key)
  ON DELETE RESTRICT;

ALTER TABLE budget_reservations
  ADD CONSTRAINT budget_reservations_idempotency_nonempty
  CHECK (length(btrim(idempotency_key)) > 0);

-- Every budget ledger entry must use the budget's currency.
ALTER TABLE budget_ledger
  DROP CONSTRAINT budget_ledger_tenant_id_budget_id_fkey;

ALTER TABLE budget_ledger
  ADD CONSTRAINT budget_ledger_budget_currency_fk
  FOREIGN KEY (tenant_id, budget_id, currency)
  REFERENCES budgets(tenant_id, id, currency)
  ON DELETE RESTRICT;

-- Prevent duplicate lifecycle postings for a single reservation while allowing
-- multiple explicit adjustment entries for reconciliation.
CREATE UNIQUE INDEX budget_ledger_one_reserve_per_reservation
  ON budget_ledger(tenant_id, reservation_id)
  WHERE reservation_id IS NOT NULL AND entry_type = 'reserve';

CREATE UNIQUE INDEX budget_ledger_one_settle_per_reservation
  ON budget_ledger(tenant_id, reservation_id)
  WHERE reservation_id IS NOT NULL AND entry_type = 'settle';

CREATE UNIQUE INDEX budget_ledger_one_release_per_reservation
  ON budget_ledger(tenant_id, reservation_id)
  WHERE reservation_id IS NOT NULL AND entry_type = 'release';

COMMENT ON CONSTRAINT budget_reservations_budget_currency_fk ON budget_reservations IS
  'Reservation currency must equal the referenced tenant budget currency.';
COMMENT ON CONSTRAINT budget_reservations_action_idempotency_fk ON budget_reservations IS
  'Reservation idempotency key must exactly match the persisted action key.';
COMMENT ON CONSTRAINT budget_ledger_budget_currency_fk ON budget_ledger IS
  'Ledger currency must equal the referenced tenant budget currency.';

-- The repository still must lock the budget row and atomically enforce:
-- spent_minor + SUM(active reservations) + new reservation <= limit_minor.
-- These relational constraints complement, but do not replace, that transaction.
