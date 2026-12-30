-- Dedicated writer for aggregate owner-entered Business Profile economics.
-- Run manually as the Neon database administrator. This script does not set a password.
-- Store the login connection only in AI_BD_PROFILE_WRITER_DATABASE_URL.
-- The role must never be used by the site's ordinary application runtime.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_profile_writer') THEN
    CREATE ROLE ai_bd_profile_writer
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$role$;

ALTER ROLE ai_bd_profile_writer
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ai_bd_profile_writer;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ai_bd_profile_writer;
REVOKE ALL PRIVILEGES ON SCHEMA public FROM ai_bd_profile_writer;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ai_business_director FROM ai_bd_profile_writer;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ai_business_director FROM ai_bd_profile_writer;

DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_bd_profile_writer', current_database());
END
$database_grants$;

GRANT USAGE ON SCHEMA ai_business_director TO ai_bd_profile_writer;
ALTER ROLE ai_bd_profile_writer SET search_path = ai_business_director, pg_catalog;

-- Only the minimum columns required for owner revalidation and the economics JSON.
GRANT SELECT ON ai_business_director.tenants,
                ai_business_director.owners,
                ai_business_director.tenant_memberships
TO ai_bd_profile_writer;

GRANT SELECT (tenant_id, currency, profile, version, timezone)
  ON ai_business_director.business_profiles TO ai_bd_profile_writer;
GRANT UPDATE (profile, version, updated_at)
  ON ai_business_director.business_profiles TO ai_bd_profile_writer;
GRANT SELECT (tenant_id, id, provider, status, capabilities) ON ai_business_director.integration_instances TO ai_bd_profile_writer;
GRANT SELECT (tenant_id, id, scope, limit_minor, spent_minor, currency, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer;
GRANT INSERT (tenant_id, name, scope, limit_minor, currency, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer;
GRANT UPDATE (name, scope, limit_minor, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer;
GRANT SELECT (tenant_id, id, integration_id, capability, resource_pattern, enabled, approval_mode, max_amount_minor, budget_limit_minor, currency, valid_from, valid_until, revoked_at, budget_id, created_at) ON ai_business_director.permission_policies TO ai_bd_profile_writer;
GRANT INSERT (tenant_id, integration_id, capability, resource_pattern, enabled, approval_mode, max_amount_minor, approval_threshold_minor, budget_limit_minor, currency, valid_from, valid_until, created_by, budget_id) ON ai_business_director.permission_policies TO ai_bd_profile_writer;
GRANT UPDATE (enabled, approval_mode, max_amount_minor, approval_threshold_minor, budget_limit_minor, currency, valid_from, valid_until, revoked_at, budget_id) ON ai_business_director.permission_policies TO ai_bd_profile_writer;
GRANT SELECT (tenant_id, budget_id, entry_type, amount_minor, created_at) ON ai_business_director.budget_ledger TO ai_bd_profile_writer;
GRANT SELECT (tenant_id, budget_id, amount_minor, status, created_at) ON ai_business_director.budget_reservations TO ai_bd_profile_writer;

-- Append-only audit evidence for owner profile and budget changes; no read/update/delete grant.
GRANT INSERT ON ai_business_director.audit_events TO ai_bd_profile_writer;

DO $verify$
DECLARE
  role_row record;
  memberships integer;
  owned_tables integer;
  other_objects text;
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
    INTO role_row FROM pg_roles WHERE rolname = 'ai_bd_profile_writer';

  IF role_row.rolsuper OR role_row.rolcreatedb OR role_row.rolcreaterole
     OR role_row.rolinherit OR role_row.rolbypassrls OR NOT role_row.rolcanlogin THEN
    RAISE EXCEPTION 'ai_bd_profile_writer has unsafe role attributes';
  END IF;

  SELECT count(*) INTO memberships
  FROM pg_auth_members m
  JOIN pg_roles member ON member.oid = m.member
  WHERE member.rolname = 'ai_bd_profile_writer';
  IF memberships <> 0 THEN
    RAISE EXCEPTION 'ai_bd_profile_writer must not inherit or SET ROLE to other roles';
  END IF;

  SELECT count(*) INTO owned_tables
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'ai_business_director' AND c.relkind IN ('r','p')
    AND r.rolname = 'ai_bd_profile_writer';
  IF owned_tables <> 0 THEN
    RAISE EXCEPTION 'ai_bd_profile_writer must not own tables';
  END IF;

  IF NOT has_table_privilege('ai_bd_profile_writer','ai_business_director.audit_events','INSERT')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.audit_events','UPDATE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.audit_events','DELETE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.audit_events','TRUNCATE') THEN
    RAISE EXCEPTION 'profile writer must have append-only audit access';
  END IF;

  IF NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.budgets','limit_minor','UPDATE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.budgets','DELETE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.budgets','TRUNCATE')
     OR NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.permission_policies','enabled','UPDATE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.permission_policies','DELETE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.permission_policies','TRUNCATE')
     OR has_column_privilege('ai_bd_profile_writer','ai_business_director.integration_instances','credential_ciphertext','SELECT')
     OR has_column_privilege('ai_bd_profile_writer','ai_business_director.integration_instances','tenant_id','UPDATE') THEN
    RAISE EXCEPTION 'profile writer budget grants exceed or miss the owner budget allowlist';
  END IF;

  IF NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','profile','SELECT')
     OR NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','version','SELECT')
     OR NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','profile','UPDATE')
     OR NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','version','UPDATE')
     OR NOT has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','updated_at','UPDATE')
     OR has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','tenant_id','UPDATE')
     OR has_column_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','currency','UPDATE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','DELETE')
     OR has_table_privilege('ai_bd_profile_writer','ai_business_director.business_profiles','TRUNCATE') THEN
    RAISE EXCEPTION 'profile writer has privileges outside the economics/profile allowlist';
  END IF;

  SELECT string_agg(format('%I.%I',n.nspname,c.relname),', ' ORDER BY n.nspname,c.relname)
    INTO other_objects
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('ai_business_director','pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
    AND c.relkind IN ('r','p','v','m','f')
    AND has_schema_privilege('ai_bd_profile_writer',n.oid,'USAGE')
    AND (has_table_privilege('ai_bd_profile_writer',c.oid,'SELECT')
      OR has_any_column_privilege('ai_bd_profile_writer',c.oid,'SELECT')
      OR has_table_privilege('ai_bd_profile_writer',c.oid,'INSERT')
      OR has_table_privilege('ai_bd_profile_writer',c.oid,'UPDATE')
      OR has_any_column_privilege('ai_bd_profile_writer',c.oid,'UPDATE')
      OR has_table_privilege('ai_bd_profile_writer',c.oid,'DELETE'));
  IF other_objects IS NOT NULL THEN
    RAISE EXCEPTION 'profile writer has privileges on non-director objects: %',other_objects;
  END IF;
END
$verify$;

SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolbypassrls
FROM pg_roles WHERE rolname='ai_bd_profile_writer';
