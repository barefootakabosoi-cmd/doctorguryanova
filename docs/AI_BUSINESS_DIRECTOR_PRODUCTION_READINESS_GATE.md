# AI Business Director — Production readiness gate

Status: not production-ready. This document is a release gate, not permission to deploy or migrate.

## Verified on 2026-12-24

- Feature branch: `feat/ai-business-director-foundation-2026-12-23`.
- Current implementation branch head at last review: `06202c3af1a5aac4bcb5be9099a90a2861078287`.
- PR #2 is open and Draft; `main` and Production have not been changed by this work.
- Preview's protected status endpoint successfully executed `SELECT 1` against Neon. This proves connectivity only. The latest Preview for the current branch head is building; no live tenant/bootstrap operation has been run.
- The previously verified baseline commit passed PostgreSQL 16 migration validation for migrations 001–011, RLS/tenant isolation, financial constraints, lint, unit tests, TypeScript and production build. The new migration 012 and membership authorizer have a fresh CI run in progress; do not treat the latest branch head as fully green until that run completes.
- The Vercel Preview build was READY. Preview and Production currently share Neon environment-variable targets; physical database isolation has not been demonstrated.

## Production blockers

### 1. Database identity and roles

The health probe uses the configured connection string and does not establish whether the database is dedicated to this application, whether it contains existing application data, or which privilege class the connection uses.

Before migrations:
- identify the exact Neon project/database/branch used by Production;
- take a provider-level backup/restore point and verify that restore is possible;
- create a dedicated migration role with only the required DDL privileges;
- create a separate runtime role that is not table owner, is not superuser, and has no `BYPASSRLS`;
- keep runtime and migration credentials separate in Vercel.

### 2. Real runtime adapter

The portable PostgreSQL package currently defines injected node-postgres-compatible interfaces. The web application only has a `postgres.js` connectivity probe. A `postgres.js` pool adapter wiring to `SqlPool`/`SqlConnection` is implemented and has passed disposable PostgreSQL integration tests. Production database identity, grants and Preview/Production isolation are still unverified.

### 3. Trusted owner identity and tenant bootstrap

The Business Director now derives a pseudonymous subject from verified Basic Auth credentials and includes `PostgresTenantMembershipAuthorizer`, which resolves the active owner membership from the database, rejects zero/multiple tenant matches, and rechecks/locks the exact membership inside the tenant transaction. Migration 012 adds RLS-scoped self-discovery through `app.actor_subject`. CI covers owner isolation, revoked membership, unit behavior and transaction locking. The authorizer is now wired into a read-only Owner Console API and UI; the UI requests a tenant snapshot only after the server verifies active owner membership. The bootstrap endpoint remains disabled by default, and no tenant creation or live migration has been run.

Required:
- keep Basic Auth as the first owner identity source and preserve the pseudonymous subject mapping;
- apply migration 012 and grant the runtime role `SELECT` on `owners`, `tenants`, and `tenant_memberships` (the runtime role must remain non-owner and `NOBYPASSRLS`);
- wire the authorizer into the Owner Console API and UI;
- enable one-time bootstrap only after database identity, backup and grants are verified;
- ensure normal runtime SQL executes under the restricted runtime role and transaction-local RLS context.

### 4. Migration sequence

Migrations 001–011 passed on a fresh disposable PostgreSQL 16 database in the baseline CI. Migration 012 is now included in the branch and its RLS assertions have passed in the latest observed CI run; the full run for the final branch head is still pending. That does not prove they are safe on an arbitrary existing database.

- Migration 006 makes `budget_reservations.policy_id` NOT NULL and requires policy attribution for non-adjustment ledger rows. It is safe on the clean empty schema tested in CI; any pre-existing rows from 001–005 require a reviewed backfill.
- Migration 008 updates existing forecast rows to set a 30-day horizon. This is a data update and must be considered when applying to a non-empty schema.
- The migration process needs a durable migration ledger, one-at-a-time application, lock/timeout policy, post-migration verification, and a tested rollback/forward-repair plan. Do not blindly rerun non-idempotent DDL.

### 5. Restore and operational safety

Before production schema changes:
- verify backup completion and point-in-time recovery availability;
- perform a restore drill into a separate database;
- record the current production commit and database identity;
- define a maintenance window and an operator rollback/forward-repair procedure;
- validate public site, admin, booking and YooKassa payment flow after the change.

## Safe rollout order

1. Confirm database identity and backup/restore.
2. Provision least-privilege migration/runtime roles and distinct credentials.
3. Implement and integration-test the `postgres.js` pool adapter.
4. Keep bootstrap disabled until database identity, backup/restore and runtime grants are verified; the read-only Owner Console API/UI is wired but still awaits a provisioned tenant.
5. Apply migrations 001–012 to an isolated disposable database using the same roles as production; run adapter, membership and Owner Console tests under the restricted runtime role.
6. Review PR #2, remove Draft only after acceptance, and obtain explicit merge/deploy approval.
7. Apply migrations to Production in a controlled maintenance window, one at a time, with verification after each.
8. Bootstrap the owner tenant and verify RLS isolation.
9. Launch only the read-only pilot. Keep execution disabled; no patient/clinical data, medical content generation, booking/payment actions, ad spend, publishing or website mutation.

## Explicit non-goals for this release

No autonomous advertising spend, campaign changes, content publication, site edits, booking/payment operations, medical content generation, or processing of patient data. These require separate domain-specific reviews and explicit owner authorization.
