-- Dedicated server-only writer for encrypted integration credentials.
-- Run manually as the Neon database administrator after migration 017.
-- Set the login password in Neon; use only in AI_BD_CREDENTIAL_WRITER_DATABASE_URL.
-- Never use this URL in browser code or as the general AI-BD runtime connection.
-- The role has no BYPASSRLS, no role memberships, and no access to site tables.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_credential_writer') THEN
    CREATE ROLE ai_bd_credential_writer
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
  END IF;
END
$role$;

ALTER ROLE ai_bd_credential_writer
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ai_bd_credential_writer;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ai_bd_credential_writer;
REVOKE ALL PRIVILEGES ON SCHEMA public FROM ai_bd_credential_writer;

DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_bd_credential_writer', current_database());
END
$database_grants$;

GRANT USAGE ON SCHEMA ai_business_director TO ai_bd_credential_writer;
GRANT EXECUTE ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) TO ai_bd_credential_writer;
ALTER ROLE ai_bd_credential_writer SET search_path = ai_business_director, pg_catalog;

-- Only the minimum rows needed to revalidate the authenticated owner.
GRANT SELECT ON ai_business_director.tenants, ai_business_director.owners, ai_business_director.tenant_memberships TO ai_bd_credential_writer;
-- Read only the identity/envelope columns needed to retrieve ciphertext; no plaintext is stored.
GRANT SELECT (tenant_id,integration_id,provider,purpose,envelope,expires_at), INSERT, DELETE
  ON ai_business_director.integration_credential_envelopes TO ai_bd_credential_writer;
GRANT UPDATE (envelope,expires_at,updated_at)
  ON ai_business_director.integration_credential_envelopes TO ai_bd_credential_writer;

-- Provider integration lifecycle: grant the same narrow allowlist to whichever
-- dedicated credential-writer login/role exists in this deployment.
DO $integration_grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_credential_writer') THEN
    EXECUTE 'GRANT SELECT (id, tenant_id, provider, display_name, status, capabilities) ON ai_business_director.integration_instances TO ai_bd_credential_writer';
    EXECUTE 'GRANT INSERT (id, tenant_id, provider, display_name, status, capabilities, created_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer';
    EXECUTE 'GRANT UPDATE (status, connected_at, last_verified_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer';
    EXECUTE 'GRANT INSERT ON ai_business_director.audit_events TO ai_bd_credential_writer';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_credential_writer_app') THEN
    EXECUTE 'GRANT SELECT (id, tenant_id, provider, display_name, status, capabilities) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT INSERT (id, tenant_id, provider, display_name, status, capabilities, created_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT UPDATE (status, connected_at, last_verified_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT INSERT ON ai_business_director.audit_events TO ai_bd_credential_writer_app';
  END IF;
END
$integration_grants$;

DO $verify$
DECLARE
  role_row record;
  memberships integer;
  owned_tables integer;
  other_objects text;
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
    INTO role_row FROM pg_roles WHERE rolname = 'ai_bd_credential_writer';

  IF role_row.rolsuper OR role_row.rolcreatedb OR role_row.rolcreaterole
     OR role_row.rolinherit OR role_row.rolbypassrls OR NOT role_row.rolcanlogin THEN
    RAISE EXCEPTION 'ai_bd_credential_writer has unsafe role attributes';
  END IF;

  SELECT count(*) INTO memberships
  FROM pg_auth_members m
  JOIN pg_roles member ON member.oid = m.member
  WHERE member.rolname = 'ai_bd_credential_writer';
  IF memberships <> 0 THEN
    RAISE EXCEPTION 'ai_bd_credential_writer must not inherit or SET ROLE to other roles';
  END IF;

  SELECT count(*) INTO owned_tables
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'ai_business_director' AND c.relkind IN ('r','p')
    AND r.rolname = 'ai_bd_credential_writer';
  IF owned_tables <> 0 THEN
    RAISE EXCEPTION 'ai_bd_credential_writer must not own tables';
  END IF;

  IF NOT has_table_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','INSERT')
     OR NOT has_table_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','DELETE')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','envelope','UPDATE')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','expires_at','UPDATE')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','updated_at','UPDATE')
     OR has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','tenant_id','UPDATE')
     OR has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','integration_id','UPDATE')
     OR has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','provider','UPDATE')
     OR has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','purpose','UPDATE')
     OR has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','created_at','UPDATE')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','envelope','SELECT')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_instances','id','SELECT')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_instances','id','INSERT')
     OR NOT has_column_privilege('ai_bd_credential_writer','ai_business_director.integration_instances','status','UPDATE')
     OR NOT has_table_privilege('ai_bd_credential_writer','ai_business_director.audit_events','INSERT')
     OR NOT has_function_privilege('ai_bd_credential_writer','ai_business_director.lock_active_owner_membership(text,uuid,uuid)','EXECUTE')
     OR has_table_privilege('ai_bd_credential_writer','ai_business_director.integration_credential_envelopes','TRUNCATE') THEN
    RAISE EXCEPTION 'credential writer must have scoped encrypted-envelope access only';
  END IF;

  IF has_table_privilege('ai_bd_runtime_readonly','ai_business_director.integration_credential_envelopes','INSERT')
     OR has_table_privilege('ai_bd_runtime_readonly','ai_business_director.integration_credential_envelopes','UPDATE')
     OR has_table_privilege('ai_bd_runtime_readonly','ai_business_director.integration_credential_envelopes','DELETE') THEN
    RAISE EXCEPTION 'read-only runtime role unexpectedly has credential write access';
  END IF;

  SELECT string_agg(format('%I.%I',n.nspname,c.relname),', ')
    INTO other_objects
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname NOT IN ('ai_business_director','pg_catalog','information_schema')
    AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
    AND c.relkind IN ('r','p','v','m','f')
    AND has_schema_privilege('ai_bd_credential_writer',n.oid,'USAGE')
    AND (has_table_privilege('ai_bd_credential_writer',c.oid,'SELECT')
      OR has_any_column_privilege('ai_bd_credential_writer',c.oid,'SELECT')
      OR has_table_privilege('ai_bd_credential_writer',c.oid,'INSERT')
      OR has_table_privilege('ai_bd_credential_writer',c.oid,'UPDATE')
      OR has_table_privilege('ai_bd_credential_writer',c.oid,'DELETE'));
  IF other_objects IS NOT NULL THEN
    RAISE EXCEPTION 'credential writer has privileges on non-director objects: %',other_objects;
  END IF;
END
$verify$;

SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolinherit,rolbypassrls
FROM pg_roles WHERE rolname='ai_bd_credential_writer';
