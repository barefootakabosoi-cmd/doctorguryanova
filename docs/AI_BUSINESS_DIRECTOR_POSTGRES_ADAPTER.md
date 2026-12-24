# AI Business Director — PostgreSQL adapter foundation

Status: infrastructure foundation; not yet a complete production persistence adapter.

## Package boundary

`packages/ai-business-director-core` remains dependency-free and contains the
domain contracts, permission evaluator, and dispatcher.

`packages/ai-business-director-postgres` contains PostgreSQL infrastructure
primitives. It uses a small node-postgres-compatible interface rather than
importing a driver, so a host can supply `pg.Pool` or another compatible pool
without coupling the core to a framework or deployment platform.

## Implemented

- `PostgresTenantUnitOfWork`: verifies active membership through an injected
  trusted server-side authorizer before acquiring a connection, opens a
  transaction, sets `app.tenant_id` using transaction-local
  `set_config(..., true)`, then revalidates and locks the membership/tenant
  authorization inside the same transaction. The lock is held until commit so
  concurrent revocation cannot race a protected operation. It commits or rolls
  back and always releases the pooled connection.
- `PostgresBudgetReservationRepository`: locks the persisted action, policy,
  and budget; revalidates the policy and exact action idempotency key/amount/
  currency; checks both the tenant-wide budget ceiling and the individual
  policy's cumulative spend ceiling; then inserts the reservation and ledger
  entry in the same transaction. Migration 006 adds policy attribution to
  reservations and ledger entries so multiple policies can safely share a budget.
- Settlement and release lock the reservation and budget, enforce legal state
  transitions, append immutable ledger records, and update actual spend in the
  same transaction. Partial settlement records actual spend and releases the
  unused remainder. Conflicting settlement retries are rejected.
- SQL interfaces are injected; no database driver, Next.js, Vercel, Redis, or
  provider SDK is imported by the portable core.

## Required host wiring

The host must:

1. Supply a real PostgreSQL pool and a trusted membership authorizer.
2. Ensure membership authorization is performed against a trusted identity
   source, for example a narrowly scoped security-definer function or a
   dedicated authorization connection. The in-transaction revalidation must
   hold a lock on the active membership and tenant status until commit. The
   normal tenant RLS context must not be fabricated from browser input.
3. Use `createPostgresTenantRepositoryFactory()` to build the complete
   tenant repository set on the transaction connection. The implementation is
   an initial adapter foundation and still requires disposable PostgreSQL
   integration tests before production use.
4. Apply migrations 001 through 006 in numeric order. A tenant without a row in `tenant_execution_controls` is fail-closed (execution disabled); enabling requires a separate trusted owner-authorized operation and audit event. Use a migration role for schema changes. Runtime roles must not own
   protected tables and must not have `BYPASSRLS`.
5. Keep budget reserve, action state transition, execution record creation, and
   audit append in the same `TenantUnitOfWork` transaction.
6. Never automatically expire or release a reservation while provider outcome
   is unknown. Reconciliation must precede an audited release.

## Validation status

Unit tests cover tenant transaction setup/rollback, reservation lock ordering,
budget ceiling checks, persisted action binding, partial settlement, and
idempotency conflicts.

A disposable PostgreSQL 16 service is now provisioned in GitHub Actions. The CI
validation script applies migrations 001–006 and checks schema creation,
financial currency/idempotency constraints, duplicate ledger protection,
immutable audit/ledger triggers, and tenant RLS read/write isolation. This is
SQL/schema validation; concurrent repository calls and the TypeScript adapter
against a live database still require a dedicated integration suite. These
migrations have not been applied to production and no live provider is connected.

## Exact owner approval scope

The approval repository accepts only the latest active-owner decision for the
exact action. The `approvals.scope` JSON must contain all of these fields:

```json
{
  "actionId": "<persisted action UUID>",
  "actionFingerprint": "<trusted canonical SHA-256 fingerprint>",
  "integrationId": "<tenant integration UUID>",
  "capability": "<exact capability key>",
  "resourceId": "<exact resource identifier>"
}
```

The separate `action_fingerprint` column must equal
`actionFingerprint`. The approver must still have an active `owner`
membership when execution is checked. The newest decision wins; rejected,
revoked, or expired decisions fail closed. Broader wildcard approval scopes
are intentionally not accepted by this first implementation.

## Execution stop semantics

The kill switch is checked at each dispatch gate, including immediately before
the external provider call. If the final gate observes a disabled switch, the
action is cancelled and its reservation is released before any provider call.
A remote request that has already crossed the provider boundary cannot be
reliably cancelled by a database flag; it remains an in-flight/uncertain side
effect and must be reconciled. The owner interface must distinguish
"prevent new actions" from "cancel an already submitted provider operation".
