-- Provision only the optional app-role grants when the dedicated runtime role exists.
-- Fresh CI databases create application roles after applying migrations; in that
-- case the credential-writer provisioning script applies the same narrow grants.
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_bd_credential_writer_app') THEN
    EXECUTE 'GRANT SELECT (id, tenant_id, provider, display_name, status, capabilities) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT INSERT (id, tenant_id, provider, display_name, status, capabilities, created_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT UPDATE (status, connected_at, last_verified_at) ON ai_business_director.integration_instances TO ai_bd_credential_writer_app';
    EXECUTE 'GRANT INSERT ON ai_business_director.audit_events TO ai_bd_credential_writer_app';
  END IF;
END
$grant$;
