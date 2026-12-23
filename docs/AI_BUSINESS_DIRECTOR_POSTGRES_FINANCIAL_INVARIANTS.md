# PostgreSQL financial invariants

The migration sequence is:

1. `001_initial_tenant_schema.sql`
2. `002_budget_ledger_and_audit_guards.sql`
3. `003_policy_budget_binding.sql`
4. `004_financial_currency_and_idempotency_constraints.sql`
5. `005_tenant_execution_control.sql`
6. `006_budget_policy_attribution.sql`

Migration 004 adds database-enforced relationships that cannot safely be left
to application validation alone:

- A permission policy bound to a budget must use that budget's currency.
- A reservation must use the referenced budget's currency.
- A reservation's idempotency key must exactly match the persisted business
  action's idempotency key.
- A ledger entry must use the referenced budget's currency.
- A reservation may receive at most one reserve, settle, and release ledger
  posting. Explicit adjustment entries remain possible for reconciliation.

## Atomic budget reservation contract

The PostgreSQL repository must reserve within one transaction:

1. Lock the target budget row with `SELECT ... FOR UPDATE`.
2. Verify tenant context, active status, period, and currency.
3. Calculate committed spend plus all active reservations for that budget.
4. Deny unless `spent_minor + active_reserved_minor + requested_minor <= limit_minor`.
5. Insert the reservation and its `reserve` ledger posting.
6. Commit before calling the external provider.

Settlement and release must also lock the reservation and budget, validate the
current reservation state, update the reservation exactly once, append the
corresponding immutable ledger posting, and update the budget aggregate in the
same transaction. Repeated settlement/release calls must be idempotent and
must not post a second financial event.

Unknown provider outcomes must keep the reservation active for reconciliation.
An expired reservation must never be released merely because its timestamp has
passed: the worker must first reconcile the provider outcome and then perform
an explicit, audited release.

## Tenant bootstrap and RLS

Tenant creation and the first owner membership are privileged bootstrap
operations. They must be performed by a trusted server-side provisioning path,
not by accepting a tenant ID or role from a browser request. Normal runtime
requests must authenticate the external subject, resolve an active membership,
derive the tenant context server-side, start a transaction, and set
`app.tenant_id` transaction-locally. Runtime roles must not own protected
tables and must not have `BYPASSRLS`.

These migrations are still drafts. They have not been applied to production;
validate them against a disposable PostgreSQL database before adopting them.
