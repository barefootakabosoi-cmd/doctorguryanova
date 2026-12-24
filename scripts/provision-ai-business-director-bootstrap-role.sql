-- Provision a short-lived first-tenant bootstrap credential.
-- Run as the Neon database administrator in the existing site database only after:
--   * all `AI_BD_*` credentials are absent from Preview and the Production database identity is verified;
--   * backup/restore is verified;
--   * migrations 001–014 are applied and verified.
--
-- This role must only be enabled for the one-time bootstrap API call. It has
-- BYPASSRLS to inspect the empty tenants table and insert the initial owner,
-- but receives no DDL, UPDATE, DELETE, table ownership, or role-management rights.
-- Set its password in Neon; use it only as AI_BD_BOOTSTRAP_DATABASE_URL.
-- Immediately after successful bootstrap, run the companion disable script and
-- remove AI_BD_BOOTSTRAP_DATABASE_URL / AI_BD_BOOTSTRAP_ENABLED from Vercel.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_bootstrap') THEN
    CREATE ROLE ai_bd_bootstrap
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END
$role$;

ALTER ROLE ai_bd_bootstrap
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;

SET search_path TO ai_business_director, pg_catalog;
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ai_bd_bootstrap;
REVOKE ALL PRIVILEGES ON SCHEMA public FROM ai_bd_bootstrap;

DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_bd_bootstrap', current_database());
END
$database_grants$;

GRANT USAGE ON SCHEMA ai_business_director TO ai_bd_bootstrap;
ALTER ROLE ai_bd_bootstrap SET search_path = ai_business_director, pg_catalog;
GRANT SELECT ON tenants TO ai_bd_bootstrap;
GRANT SELECT (id) ON owners TO ai_bd_bootstrap;
GRANT INSERT ON tenants, owners, tenant_memberships, business_profiles TO ai_bd_bootstrap;

DO $verify$
DECLARE
  role_row record;
  inherited_roles integer;
  owned_tables integer;
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
  INTO role_row
  FROM pg_roles
  WHERE rolname = 'ai_bd_bootstrap';

  IF role_row.rolsuper OR role_row.rolcreatedb OR role_row.rolcreaterole
     OR role_row.rolinherit OR NOT role_row.rolbypassrls OR NOT role_row.rolcanlogin THEN
    RAISE EXCEPTION 'ai_bd_bootstrap has unsafe role attributes';
  END IF;

  SELECT count(*) INTO inherited_roles
  FROM pg_auth_members m
  JOIN pg_roles member ON member.oid = m.member
  WHERE member.rolname = 'ai_bd_bootstrap';

  SELECT count(*) INTO owned_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_roles r ON r.oid = c.relowner
  WHERE n.nspname = 'ai_business_director'
    AND c.relkind IN ('r','p')
    AND r.rolname = 'ai_bd_bootstrap';

  IF inherited_roles <> 0 OR owned_tables <> 0 THEN
    RAISE EXCEPTION 'ai_bd_bootstrap must not inherit roles or own tables';
  END IF;

  IF NOT has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenants', 'SELECT')
     OR NOT has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenants', 'INSERT')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenants', 'UPDATE')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenants', 'DELETE')
     OR NOT has_table_privilege('ai_bd_bootstrap', 'ai_business_director.owners', 'INSERT')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.owners', 'UPDATE')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.owners', 'DELETE')
     OR NOT has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenant_memberships', 'INSERT')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenant_memberships', 'UPDATE')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.tenant_memberships', 'DELETE')
     OR NOT has_table_privilege('ai_bd_bootstrap', 'ai_business_director.business_profiles', 'INSERT')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.business_profiles', 'UPDATE')
     OR has_table_privilege('ai_bd_bootstrap', 'ai_business_director.business_profiles', 'DELETE') THEN
    RAISE EXCEPTION 'ai_bd_bootstrap grants exceed the first-tenant operation';
  END IF;
END
$verify$;

SELECT rolname, rolcanlogin, rolsuper, rolbypassrls, rolinherit
FROM pg_roles
WHERE rolname = 'ai_bd_bootstrap';
