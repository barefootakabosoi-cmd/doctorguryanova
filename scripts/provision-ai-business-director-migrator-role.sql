-- Provision a dedicated migration-only role for the Business Director schema.
-- Run as the Neon project/database administrator in the existing site database.
-- Only the isolated ai_business_director schema is created for this product.
-- This role intentionally has BYPASSRLS because migrations include controlled
-- data backfills on FORCE ROW LEVEL SECURITY tables. It must never be used by
-- the web runtime and must not be a superuser or role administrator.
--
-- This script does not set a password. Set a strong role password in Neon,
-- use AI_BD_MIGRATION_DATABASE_URL only for the controlled migration window,
-- then remove that variable and ALTER ROLE ai_bd_migrator NOLOGIN.
-- Keep this role as owner of the Business Director schema objects.

DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_migrator') THEN
    CREATE ROLE ai_bd_migrator
      LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;
  END IF;
END
$role$;

ALTER ROLE ai_bd_migrator
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT BYPASSRLS;

DO $database_grants$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_bd_migrator', current_database());
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM ai_bd_migrator', current_database());
END
$database_grants$;

DO $schema$
DECLARE schema_owner text;
BEGIN
  SELECT r.rolname INTO schema_owner
  FROM pg_namespace n JOIN pg_roles r ON r.oid = n.nspowner
  WHERE n.nspname = 'ai_business_director';

  IF schema_owner IS NULL THEN
    EXECUTE 'CREATE SCHEMA ai_business_director AUTHORIZATION ai_bd_migrator';
  ELSIF schema_owner <> 'ai_bd_migrator' THEN
    RAISE EXCEPTION 'ai_business_director schema already exists with unexpected owner: %', schema_owner;
  END IF;
END
$schema$;

GRANT USAGE, CREATE ON SCHEMA ai_business_director TO ai_bd_migrator;
REVOKE CREATE ON SCHEMA public FROM ai_bd_migrator;
ALTER ROLE ai_bd_migrator SET search_path = ai_business_director, pg_catalog;

DO $verify$
DECLARE
  role_row record;
  inherited_roles integer;
BEGIN
  SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls, rolcanlogin
  INTO role_row
  FROM pg_roles
  WHERE rolname = 'ai_bd_migrator';

  IF role_row.rolsuper OR role_row.rolcreatedb OR role_row.rolcreaterole
     OR role_row.rolinherit OR NOT role_row.rolbypassrls OR NOT role_row.rolcanlogin
     OR has_database_privilege('ai_bd_migrator', current_database(), 'CREATE')
     OR has_schema_privilege('ai_bd_migrator', 'public', 'CREATE')
     OR NOT has_schema_privilege('ai_bd_migrator', 'ai_business_director', 'CREATE') THEN
    RAISE EXCEPTION 'ai_bd_migrator has unsafe role attributes';
  END IF;

  SELECT count(*) INTO inherited_roles
  FROM pg_auth_members m
  JOIN pg_roles member ON member.oid = m.member
  WHERE member.rolname = 'ai_bd_migrator';

  IF inherited_roles <> 0 THEN
    RAISE EXCEPTION 'ai_bd_migrator must not inherit or SET ROLE to other roles';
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
WHERE rolname = 'ai_bd_migrator';
