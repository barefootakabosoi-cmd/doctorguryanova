# AI Business Director — Production readiness gate

Status: not production-ready. This document is a release gate, not permission to deploy or migrate.

## Verified on 2026-12-24

- Feature branch: `feat/ai-business-director-foundation-2026-12-23`.
- Current implementation branch head at last review: `c0b192e8dd9da58a7e339323f96a14b8722300b6`.
- PR #2 is open and Draft; `main` and Production have not been changed by this work.
- Latest branch-head Preview deployment `dpl_ELYs9SEYkECAuP9ghkg4DThsFmSq` is READY for commit `c0b192e8dd9da58a7e339323f96a14b8722300b6`.
- GitHub Actions run `51652843617` passed on that exact commit: PostgreSQL 16 migrations 001–013, RLS/tenant isolation, financial constraints, lint, unit and PostgreSQL adapter tests, TypeScript and production build.
- Unauthenticated requests to `/admin/business-director`, `/api/admin/business-director/status`, and `/api/admin/business-director/overview` returned HTTP 401 with `WWW-Authenticate: Basic realm=Admin`. This confirms an outer Basic Auth gate only; it does not verify authenticated application-level owner authorization or a tenant snapshot.
- Current Production deployment remains on `main` commit `011831128d3351371e598a12e5e28cfc1e105e67`; the feature PR is not merged.
- Vercel environment inventory shows Neon integration variables (`DATABASE_URL`, `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`) configured for both `preview` and `production` from the same integration configuration. The actual resolved database identity was not read, so physical Preview/Production separation is unproven and must be treated as a blocker.
- No `AI_BD_RUNTIME_DATABASE_URL`, `AI_BD_BOOTSTRAP_DATABASE_URL`, or `AI_BD_BOOTSTRAP_ENABLED` project environment variable is configured. The Business Director runtime now fails closed unless its dedicated `AI_BD_RUNTIME_DATABASE_URL` is supplied; it will not fall back to the site's generic `DATABASE_URL`/`POSTGRES_*` credentials. Bootstrap remains unavailable/disabled.

## Production blockers

### 1. Database identity and roles

The health probe uses the configured connection string and does not establish whether the database is dedicated to this application, whether it contains existing application data, or which privilege class the connection uses. Vercel currently targets the same Neon integration configuration at both Preview and Production. Until separate Neon branch/database identities are demonstrated, Preview must be considered potentially connected to the live Production database.

Before migrations:
- create a separate Neon branch/database for Preview and configure Preview-only connection variables; retain Production connection variables only on Production;
- verify the resolved Neon project/database/branch identity independently for Preview and Production without exposing connection strings;
- identify the exact Neon project/database/branch used by Production;
- take a provider-level backup/restore point and verify that restore is possible;
- create a dedicated migration-only role: non-superuser, `BYPASSRLS`, no `CREATEROLE`/`CREATEDB`, and `CREATE` only on the dedicated database/schema; it may own the Business Director objects but must never be used by the app runtime;
- create a separate runtime role that is not table owner, is not superuser, and has no `BYPASSRLS`; for the first pilot, use the provided SELECT-only role provisioning script;
- configure only that role's connection string as `AI_BD_RUNTIME_DATABASE_URL`, separately for Preview and Production;
- configure `AI_BD_MIGRATION_DATABASE_URL` only for the controlled migration window, then remove it and set the migration role to `NOLOGIN` while retaining object ownership;
- keep runtime, migration/bootstrap and site's legacy database credentials separate in Vercel;
- use a temporary, separately controlled bootstrap credential with `BYPASSRLS` only for the one-time first-tenant operation (the bootstrap code must inspect whether any tenant exists); remove that credential and disable the bootstrap flag immediately after successful verification. Never use this credential for normal runtime.

### 2. Real runtime adapter

The portable PostgreSQL package currently defines injected node-postgres-compatible interfaces. The web application only has a `postgres.js` connectivity probe. A `postgres.js` pool adapter wiring to `SqlPool`/`SqlConnection` is implemented and passed disposable PostgreSQL integration tests. The Business Director runtime now requires an explicit `AI_BD_RUNTIME_DATABASE_URL` and refuses to reuse generic site database credentials; unit tests cover fail-closed behavior. Migrations 013–014 add self-lookup policies on `owners` and `tenants`, so the authenticated owner can discover only their own active business before a tenant context exists. The disposable PostgreSQL validation checks owner-row isolation, tenant self-discovery and a SELECT-only pilot runtime role. Production database identity, grants and Preview/Production isolation are still unverified.

### 3. Trusted owner identity and tenant bootstrap

The Business Director now derives a pseudonymous subject from verified Basic Auth credentials and includes `PostgresTenantMembershipAuthorizer`, which resolves the active owner membership from the database, rejects zero/multiple tenant matches, and rechecks/locks the exact membership inside the tenant transaction. Migrations 012–014 add RLS-scoped self-discovery through `app.actor_subject` for memberships, owners and tenants. CI covers owner and tenant isolation, revoked membership, unit behavior and transaction locking. The authorizer is now wired into a read-only Owner Console API and UI; the UI requests a tenant snapshot only after the server verifies active owner membership. The bootstrap endpoint remains disabled by default, and no tenant creation or live migration has been run.

Required:
- keep Basic Auth as the first owner identity source and preserve the pseudonymous subject mapping;
- apply migrations 012–014 and grant the runtime role `SELECT` on the read-only pilot tables (the runtime role must remain non-owner, `NOINHERIT` and `NOBYPASSRLS`);
- wire the authorizer into the Owner Console API and UI;
- enable one-time bootstrap only after database identity, backup and grants are verified; the bootstrap credential must be separate, temporary and capable of bypassing forced RLS for the guarded first-tenant operation, then be removed;
- ensure normal runtime SQL executes under the restricted runtime role and transaction-local RLS context.

### 4. Migration sequence

Migrations 001–012 passed on a fresh disposable PostgreSQL 16 database in GitHub Actions run `51652843617` for branch head `c0b192e8dd9da58a7e339323f96a14b8722300b6`. Migrations 013–014 and the new read-only role validation are newer and await a completed CI run. Even a green disposable-database run does not prove migrations are safe on an arbitrary existing database.

- Migration 006 makes `budget_reservations.policy_id` NOT NULL and requires policy attribution for non-adjustment ledger rows. It is safe on the clean empty schema tested in CI; any pre-existing rows from 001–005 require a reviewed backfill.
- Migration 008 updates existing forecast rows to set a 30-day horizon. This is a data update and must be considered when applying to a non-empty schema.
- The migration runner `scripts/apply-ai-business-director-migrations.sh` now uses a durable checksum ledger, a PostgreSQL advisory lock, and one transaction per migration; changed checksums fail closed. CI exercises the runner twice under a non-superuser `BYPASSRLS` migrator role to verify apply/skip behavior. Production still needs a reviewed lock/timeout policy, post-migration verification, and a tested rollback/forward-repair plan. Do not blindly rerun non-idempotent DDL.

### 5. Restore and operational safety

Before production schema changes:
- verify backup completion and point-in-time recovery availability;
- perform a restore drill into a separate database;
- record the current production commit and database identity;
- define a maintenance window and an operator rollback/forward-repair procedure;
- validate public site, admin, booking and YooKassa payment flow after the change.

## Safe rollout order

1. Separate Preview and Production Neon branches/databases and verify their identities.
2. Confirm Production database identity and backup/restore.
3. Provision separate migration and runtime roles. Use `scripts/provision-ai-business-director-migrator-role.sql` for the temporary non-superuser migrator and `scripts/provision-ai-business-director-readonly-role.sql` for the SELECT-only runtime role. Set passwords in Neon, use `AI_BD_MIGRATION_DATABASE_URL` only during the migration window, and configure `AI_BD_RUNTIME_DATABASE_URL` only after validating the read-only grants. Disable migrator login and remove its URL after migrations. Keep the one-time bootstrap credential separate and remove it after bootstrap.
4. Confirm the `postgres.js` pool adapter and owner membership authorizer against disposable PostgreSQL under production-equivalent restricted roles.
5. Keep bootstrap disabled until database identity, backup/restore and runtime grants are verified; the read-only Owner Console API/UI is wired but still awaits a provisioned tenant.
6. Apply migrations 001–014 to the isolated Preview/test database; run adapter, membership and Owner Console tests under the restricted runtime role.
7. Review PR #2, remove Draft only after acceptance, and obtain explicit merge/deploy approval.
8. Apply migrations to Production in a controlled maintenance window, one at a time, with verification after each.
9. Bootstrap the owner tenant and verify RLS isolation.
10. Launch only the read-only pilot. Keep execution disabled; no patient/clinical data, medical content generation, booking/payment actions, ad spend, publishing or website mutation.

## Explicit non-goals for this release

No autonomous advertising spend, campaign changes, content publication, site edits, booking/payment operations, medical content generation, or processing of patient data. These require separate domain-specific reviews and explicit owner authorization.
