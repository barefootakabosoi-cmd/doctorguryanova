-- Run as the database administrator immediately after the migration window.
-- Keep ai_bd_migrator as owner of the Business Director schema objects, but
-- prevent interactive/runtime login and disable BYPASSRLS between migrations.
ALTER ROLE ai_bd_migrator NOLOGIN NOBYPASSRLS;
DO $database_revoke$
BEGIN
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM ai_bd_migrator', current_database());
END
$database_revoke$;
REVOKE CREATE ON SCHEMA public FROM ai_bd_migrator;
