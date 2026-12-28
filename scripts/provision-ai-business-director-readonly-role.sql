-- Provision the read-only runtime role for the Business Director pilot.
-- Run against the existing site database only after the isolated
-- ai_business_director schema and migrations 001–017 have been verified.
--
-- This script deliberately does not set a password. Create/set the login secret
-- for ai_bd_runtime_readonly in the Neon dashboard, then store its connection
-- string only as AI_BD_RUNTIME_DATABASE_URL in the matching Vercel environment.
--
-- The role is intentionally SELECT-only. No sequences, DML, DDL, ownership,
-- role membership, BYPASSRLS, or superuser privileges are granted.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_runtime_readonly') THEN
    CREATE ROLE ai_bd_runtime_readonly
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$role$;

ALTER ROLE ai_bd_runtime_readonly
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

SET search_path TO ai_business_director, pg_catalog;

-- Remove any previous table-level or column-level grants before rebuilding
-- the narrow allowlist. In particular, never expose encrypted credentials.
REVOKE ALL PRIVILEGES ON integration_instances FROM ai_bd_runtime_readonly;
REVOKE SELECT (credential_ciphertext, credential_key_version) ON integration_instances FROM ai_bd_runtime_readonly;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ai_bd_runtime_readonly;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ai_bd_runtime_readonly;
REVOKE ALL PRIVILEGES ON SCHEMA public FROM ai_bd_runtime_readonly;
DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_bd_runtime_readonly', current_database());
END
$database_grants$;

GRANT USAGE ON SCHEMA ai_business_director TO ai_bd_runtime_readonly;
GRANT EXECUTE ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) TO ai_bd_runtime_readonly;
ALTER ROLE ai_bd_runtime_readonly SET search_path = ai_business_director, pg_catalog;

GRANT SELECT ON
  tenants,
  owners,
  tenant_memberships,
  proposals,
  action_executions,
  budgets,
  budget_reservations,
  audit_events,
  business_cycle_runs,
  business_cycle_run_events,
  business_opportunities,
  forecasts,
  actual_results,
  ai_business_director_schema_migrations
TO ai_bd_runtime_readonly;

-- Integration credentials are encrypted and never needed by the read-only
-- Owner Console. Grant only the non-secret columns it actually reads.
GRANT SELECT (
  id, tenant_id, provider, display_name, status, capabilities,
  connected_at, last_verified_at, created_at
) ON integration_instances TO ai_bd_runtime_readonly;

DO $verify$
DECLARE
  role_row record;
  missing_rls text;
  inherited_roles integer;
  owned_tables integer;
  site_objects text;
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
  INTO role_row
  FROM pg_roles
  WHERE rolname = 'ai_bd_runtime_readonly';

  IF role_row.rolsuper OR role_row.rolcreatedb OR role_row.rolcreaterole
     OR role_row.rolinherit OR role_row.rolbypassrls OR NOT role_row.rolcanlogin THEN
    RAISE EXCEPTION 'ai_bd_runtime_readonly has unsafe role attributes';
  END IF;

  SELECT count(*) INTO inherited_roles
  FROM pg_auth_members m
  JOIN pg_roles r ON r.oid = m.roleid
  JOIN pg_roles member ON member.oid = m.member
  WHERE member.rolname = 'ai_bd_runtime_readonly';

  IF inherited_roles <> 0 THEN
    RAISE EXCEPTION 'ai_bd_runtime_readonly must not inherit or SET ROLE to other roles';
  END IF;

  SELECT count(*) INTO owned_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'ai_business_director'
    AND c.relkind IN ('r','p')
    AND r.rolname = 'ai_bd_runtime_readonly';

  IF owned_tables <> 0 THEN
    RAISE EXCEPTION 'ai_bd_runtime_readonly must not own tables';
  END IF;

  SELECT string_agg(required.table_name, ', ')
  INTO missing_rls
  FROM unnest(ARRAY[
    'tenants','owners','tenant_memberships','proposals','action_executions',
    'integration_instances','budgets','budget_reservations','audit_events',
    'business_cycle_runs','business_cycle_run_events','business_opportunities',
    'forecasts','actual_results','integration_credential_envelopes'
  ]) AS required(table_name)
  LEFT JOIN pg_class c ON c.relname = required.table_name
  LEFT JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'ai_business_director'
  WHERE n.oid IS NULL OR NOT c.relrowsecurity;

  IF missing_rls IS NOT NULL THEN
    RAISE EXCEPTION 'RLS is not enabled on required runtime tables: %', missing_rls;
  END IF;

  IF has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_credential_envelopes', 'SELECT')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_credential_envelopes', 'INSERT')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_credential_envelopes', 'UPDATE')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_credential_envelopes', 'DELETE') THEN
    RAISE EXCEPTION 'Read-only runtime role must never access encrypted provider credentials';
  END IF;

  -- A role-specific REVOKE cannot cancel privileges inherited from PUBLIC.
  -- Refuse provisioning if any non-director application schema is readable or writable.
  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ' ORDER BY n.nspname, c.relname)
  INTO site_objects
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname NOT IN ('ai_business_director', 'pg_catalog', 'information_schema')
    AND n.nspname NOT LIKE 'pg_toast%'
    AND n.nspname NOT LIKE 'pg_temp_%'
    AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
    AND has_schema_privilege('ai_bd_runtime_readonly', n.oid, 'USAGE')
    AND (
      has_table_privilege('ai_bd_runtime_readonly', c.oid, 'SELECT')
      OR has_any_column_privilege('ai_bd_runtime_readonly', c.oid, 'SELECT')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'INSERT')
      OR has_any_column_privilege('ai_bd_runtime_readonly', c.oid, 'INSERT')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'UPDATE')
      OR has_any_column_privilege('ai_bd_runtime_readonly', c.oid, 'UPDATE')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'DELETE')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'TRUNCATE')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'REFERENCES')
      OR has_any_column_privilege('ai_bd_runtime_readonly', c.oid, 'REFERENCES')
      OR has_table_privilege('ai_bd_runtime_readonly', c.oid, 'TRIGGER')
    );

  IF site_objects IS NOT NULL THEN
    RAISE EXCEPTION 'runtime role has privileges on non-director database objects: %', site_objects;
  END IF;

  IF has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'SELECT')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'INSERT')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'UPDATE')
     OR has_table_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'DELETE')
     OR has_column_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'credential_ciphertext', 'SELECT')
     OR has_column_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'credential_key_version', 'SELECT')
     OR NOT has_column_privilege('ai_bd_runtime_readonly', 'ai_business_director.integration_instances', 'provider', 'SELECT') THEN
    RAISE EXCEPTION 'runtime role must not read encrypted integration credentials';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(ARRAY[
      'tenants','owners','tenant_memberships','proposals','action_executions',
      'budgets','budget_reservations','audit_events',
      'business_cycle_runs','business_cycle_run_events','business_opportunities',
      'forecasts','actual_results'
    ]) AS required(table_name)
    WHERE NOT has_table_privilege(
      'ai_bd_runtime_readonly', format('ai_business_director.%I', required.table_name), 'SELECT'
    )
       OR has_table_privilege(
      'ai_bd_runtime_readonly', format('ai_business_director.%I', required.table_name), 'INSERT'
    )
       OR has_table_privilege(
      'ai_bd_runtime_readonly', format('ai_business_director.%I', required.table_name), 'UPDATE'
    )
       OR has_table_privilege(
      'ai_bd_runtime_readonly', format('ai_business_director.%I', required.table_name), 'DELETE'
    )
  ) THEN
    RAISE EXCEPTION 'read-only privilege verification failed for one or more runtime tables';
  END IF;
END
$verify$;

SELECT
  rolname,
  rolcanlogin,
  rolsuper,
  rolcreatedb,
  rolcreaterole,
  rolinherit,
  rolbypassrls
FROM pg_roles
WHERE rolname = 'ai_bd_runtime_readonly';
