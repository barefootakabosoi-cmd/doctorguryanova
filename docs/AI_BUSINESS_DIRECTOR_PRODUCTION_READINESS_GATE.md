# AI Business Director — Production readiness gate

Status: not production-ready. This document is a release gate, not permission to deploy or migrate.

## Verified on 2026-12-24 (latest inspection)

- Feature branch: `feat/ai-business-director-foundation-2026-12-23`.
- Current feature branch HEAD: `65c8dee6dbb7221ef2cc5263a23c4b004950d0da`.
- PR #2 remains open and Draft; it is not merged.
- GitHub Actions run `51657927681` passed on the exact feature branch HEAD, including PostgreSQL 16 migrations 001–014, migration runner and role provisioning checks, RLS/tenant isolation, financial constraints, lint, unit/PostgreSQL adapter tests, TypeScript and production build.
- Latest observed READY Preview deployment is commit `7a9156a72b59d32e75fb78e8e7256f6417f0d11e`, not the current feature HEAD. There is no verified READY Preview for HEAD `65c8dee6dbb7221ef2cc5263a23c4b004950d0da` yet.
- Unauthenticated requests to the Owner Console and its APIs previously returned HTTP 401 with `WWW-Authenticate: Basic realm=Admin`. This confirms the outer Basic Auth gate only; authenticated owner authorization and tenant snapshot have not been proven against a provisioned tenant.
- GitHub `main` currently points to `011831128d3351371e598a12e5e28cfc1e105e67`, but the latest Vercel deployment aliased to `doctorguryanova.ru` and `www.doctorguryanova.ru` is Production deployment `dpl_HU5J2AB2BH8GNWhNvA7XaDYjdX97` at commit `d77fd1a64dba131d3115412deb386a131d853f9c`. That deployment's Git metadata says `main`, while GitHub `main` is three commits behind it. The three commits add tenant self-lookup migration 014, the checksummed migration runner and migrator-role provisioning script. This GitHub-main/Vercel-production divergence must be reconciled before the next Production deployment; do not assume `main` currently describes the live artifact.
- Verified project domains are `doctorguryanova.ru` and `www.doctorguryanova.ru`; `www` redirects to the apex domain.
- Vercel environment inventory (names and targets only; secret values were not requested) shows Neon integration variables including `DATABASE_URL`, `POSTGRES_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING`, `PGHOST`, `PGDATABASE`, `PGUSER`, and `PGPASSWORD` scoped to both `preview` and `production` and tied to the same Neon integration store/configuration. Actual resolved database identity remains unknown. Treat Preview/Production DB separation as unproven and a blocker.
- No `AI_BD_RUNTIME_DATABASE_URL`, `AI_BD_MIGRATION_DATABASE_URL`, `AI_BD_BOOTSTRAP_DATABASE_URL`, or `AI_BD_BOOTSTRAP_ENABLED` variable is configured. The Business Director runtime fails closed without its dedicated runtime URL and does not fall back to generic site DB credentials. Bootstrap remains disabled/unavailable.

## Production blockers

### 1. Database identity and roles

The health probe uses the configured connection string and does not establish whether the database contains existing application data or which privilege class the connection uses. Vercel currently targets the same Neon integration configuration at both Preview and Production. Therefore no `AI_BD_*` credential may be added to Preview; the Director must remain unavailable there.

Before migrations:
- keep all `AI_BD_*` credentials out of Preview; provision `AI_BD_RUNTIME_DATABASE_URL` for Production only after the production database identity and backup/restore have been verified; Preview must remain fail-closed;
- verify the resolved Neon project/database/branch identity independently for Preview and Production without exposing connection strings;
- identify the exact Neon project/database/branch used by Production;
- take a provider-level backup/restore point and verify that restore is possible;
- create a dedicated migration-only role: non-superuser, `BYPASSRLS`, no `CREATEROLE`/`CREATEDB`, no database-level `CREATE`, and `CREATE` only on the isolated `ai_business_director` schema inside the existing site database; it may own only Business Director objects and must never be used by the app runtime; provisioning must fail if it can inherit access to site objects outside the Director schema;
- create a separate runtime role that is not table owner, is not superuser, and has no `BYPASSRLS`; for the first pilot, use the provided SELECT-only role provisioning script, which verifies that the role has no inherited read/write privileges on non-Director schemas;
- configure only that role's connection string as `AI_BD_RUNTIME_DATABASE_URL` in Production; keep the variable absent from Preview;
- use `AI_BD_MIGRATION_DATABASE_URL` only in the controlled operator migration window, then remove it and run `scripts/disable-ai-business-director-migrator-role.sql` to set the migration role to `NOLOGIN NOBYPASSRLS` while retaining object ownership;
- keep runtime, migration/bootstrap and site's legacy database credentials separate in Vercel;
- use a temporary, separately controlled bootstrap credential with `BYPASSRLS` only for the one-time first-tenant operation (the bootstrap code must inspect whether any tenant exists); remove that credential and disable the bootstrap flag immediately after successful verification. Never use this credential for normal runtime.

### 2. Real runtime adapter

The portable PostgreSQL package currently defines injected node-postgres-compatible interfaces. The web application only has a `postgres.js` connectivity probe. A `postgres.js` pool adapter wiring to `SqlPool`/`SqlConnection` is implemented and passed disposable PostgreSQL integration tests. The Business Director runtime now requires an explicit `AI_BD_RUNTIME_DATABASE_URL` and refuses to reuse generic site database credentials; unit tests cover fail-closed behavior. Migrations 013–014 add self-lookup policies on `owners` and `tenants`, so the authenticated owner can discover only their own active business before a tenant context exists. The disposable PostgreSQL validation checks owner-row isolation, tenant self-discovery and a SELECT-only pilot runtime role. Production database identity, grants and Preview/Production isolation are still unverified.

### 3. Trusted owner identity and tenant bootstrap

The Business Director now derives a pseudonymous subject from verified Basic Auth credentials and includes `PostgresTenantMembershipAuthorizer`, which resolves the active owner membership from the database, rejects zero/multiple tenant matches, and rechecks the exact membership inside the tenant transaction. Migrations 012–014 add RLS-scoped self-discovery through `app.actor_subject` for memberships, owners and tenants. CI covers owner and tenant isolation, revoked membership, unit behavior and transaction revalidation. The authorizer is now wired into a read-only Owner Console API and UI; the UI requests a tenant snapshot only after the server verifies active owner membership. The bootstrap endpoint remains disabled by default, and no tenant creation or live migration has been run.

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
- perform a restore drill into an isolated non-production restore target before any Production DDL; this is a verification step, not a permanent second database for another tenant;
- record the current production commit and database identity;
- define a maintenance window and an operator rollback/forward-repair procedure;
- validate public site, admin, booking and YooKassa payment flow after the change.

## Safe rollout order

1. Keep every `AI_BD_*` variable absent from Preview; verify the exact Production Neon project/database/branch without exposing credentials.
2. Confirm Production database identity, provider backup and a successful restore drill into an isolated non-production target.
3. Provision separate migration and runtime roles inside the existing site database; keep the Director schema isolated from the site's `public` schema. Use `scripts/provision-ai-business-director-migrator-role.sql` for the temporary non-superuser migrator and `scripts/provision-ai-business-director-readonly-role.sql` for the SELECT-only runtime role. Set passwords in Neon, use `AI_BD_MIGRATION_DATABASE_URL` only during the migration window, and configure `AI_BD_RUNTIME_DATABASE_URL` only after validating the read-only grants. Disable migrator login and remove its URL after migrations. Keep the one-time bootstrap credential separate and remove it after bootstrap.
4. Confirm the `postgres.js` pool adapter and owner membership authorizer against disposable PostgreSQL under production-equivalent restricted roles.
5. Keep bootstrap disabled until database identity, backup/restore and runtime grants are verified; the read-only Owner Console API/UI is wired but still awaits a provisioned tenant.
6. Apply migrations 001–014 only to disposable PostgreSQL in CI and, if required, to a restored non-production clone of the Production database. Do not apply them to the shared Preview database. Keep Preview fail-closed and run adapter, membership and Owner Console tests under the restricted runtime role.
7. Review PR #2, remove Draft only after acceptance, and obtain explicit merge/deploy approval.
8. Apply migrations to Production in a controlled maintenance window, one at a time, with verification after each.
9. Bootstrap the owner tenant and verify RLS isolation.
10. Launch only the read-only pilot. Keep execution disabled; no patient/clinical data, medical content generation, booking/payment actions, ad spend, publishing or website mutation.

## Explicit non-goals for this release

No autonomous advertising spend, campaign changes, content publication, site edits, booking/payment operations, medical content generation, or processing of patient data. These require separate domain-specific reviews and explicit owner authorization.
