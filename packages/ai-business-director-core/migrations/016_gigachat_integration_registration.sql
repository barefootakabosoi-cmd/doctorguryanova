-- Allow the dedicated credential writer to register and verify a provider integration.
-- It may create only the integration identity/capability row and update connection state.
-- It cannot change tenant ownership, provider identity, display name, or capabilities.

GRANT SELECT (id, tenant_id, provider, display_name, status, capabilities)
  ON ai_business_director.integration_instances TO ai_bd_credential_writer_app;

GRANT INSERT (id, tenant_id, provider, display_name, status, capabilities, created_at)
  ON ai_business_director.integration_instances TO ai_bd_credential_writer_app;

GRANT UPDATE (status, connected_at, last_verified_at)
  ON ai_business_director.integration_instances TO ai_bd_credential_writer_app;

GRANT INSERT ON ai_business_director.audit_events TO ai_bd_credential_writer_app;
