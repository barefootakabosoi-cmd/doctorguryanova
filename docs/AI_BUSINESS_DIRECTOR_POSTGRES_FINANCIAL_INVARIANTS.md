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
3. Calculate tenant-wide committed spend plus all active reservations for the budget.
4. Calculate settled spend plus active reservations attributed to the exact permission policy.
5. Deny unless both the tenant budget ceiling and policy cumulative ceiling remain within limits.
6. Insert the reservation and its `reserve` ledger posting with `policy_id`.
7. Commit before calling the external provider.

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

## Policy-level spend attribution

Migration 006 adds `policy_id` to reservations and non-adjustment ledger
entries. The repository enforces two independent ceilings:

- Tenant budget: `budgets.spent_minor + all active reservations + requested`.
- Permission policy: `settled ledger entries for policy + active reservations for policy + requested`.

This prevents two policies that share one tenant budget from incorrectly
sharing or consuming one another's cumulative policy allowance. All money
remains integer minor units and all aggregate reads occur after locking the
shared budget row.

Migration 006 is intentionally a foundation-stage schema transition: it makes
`budget_reservations.policy_id` mandatory and requires policy attribution for
all non-adjustment ledger entries. Because earlier draft migrations did not
record policy attribution, do not apply migration 006 to a database containing
reservation/ledger rows from migrations 001–005 without an explicit, reviewed
backfill. The current rollout plan is to validate the complete sequence against
a fresh disposable database; no production database has been migrated.
