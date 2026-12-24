-- Run immediately after the one-time bootstrap succeeds.
-- Also remove AI_BD_BOOTSTRAP_DATABASE_URL and set AI_BD_BOOTSTRAP_ENABLED=false
-- (or remove the flag) in Vercel for every environment.
SET search_path TO ai_business_director, pg_catalog;
REVOKE INSERT ON tenants, owners, tenant_memberships, business_profiles FROM ai_bd_bootstrap;
REVOKE SELECT ON tenants FROM ai_bd_bootstrap;
REVOKE SELECT (id) ON owners FROM ai_bd_bootstrap;
REVOKE USAGE ON SCHEMA ai_business_director FROM ai_bd_bootstrap;
DO $database_revoke$
BEGIN
  EXECUTE format('REVOKE CONNECT ON DATABASE %I FROM ai_bd_bootstrap', current_database());
END
$database_revoke$;
ALTER ROLE ai_bd_bootstrap NOLOGIN NOBYPASSRLS;
