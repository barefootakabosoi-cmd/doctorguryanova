# AI Business Director — Preview rollout

## Stage 1: database connectivity

The /admin/business-director page and
/api/admin/business-director/status endpoint provide an authenticated,
read-only PostgreSQL connectivity probe.

- Runtime: Node.js.
- Connection: Neon-provided DATABASE_URL, with Vercel Postgres-compatible
  fallbacks POSTGRES_PRISMA_URL and POSTGRES_URL.
- Probe: SELECT 1 only.
- No migrations, tenant bootstrap, business data reads, patient data reads,
  background jobs, or external provider calls.
- The API response never includes connection strings or raw driver errors.

## Required rollout gates

1. Confirm Preview and Production resolve to separate Neon branches/databases.
2. Apply migrations 001–011 only to the isolated Preview database after a fresh
   database validation. Migration 006 requires a fresh schema or a reviewed
   backfill if earlier draft data exists.
3. Provision the initial tenant and owner membership only through a trusted
   server-side bootstrap path. Never accept a tenant ID or role from a browser.
4. Verify RLS with separate tenants and a non-owner runtime role.
5. Keep all execution controls disabled for the doctor pilot. No patient,
   booking, payment, medical-content, advertising-spend, or publication actions.

Production migration and deployment require a separate explicit owner approval.
