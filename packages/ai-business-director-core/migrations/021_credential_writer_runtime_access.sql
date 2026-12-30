-- Restore the least-privilege credential-writer grants required by the encrypted vault
-- and integration verification/import routes. The role remains tenant-scoped by FORCE RLS.
DO $grants$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['ai_bd_credential_writer','ai_bd_credential_writer_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'GRANT SELECT (tenant_id,integration_id,provider,purpose,envelope,expires_at) ON TABLE ai_business_director.integration_credential_envelopes TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT INSERT, DELETE ON TABLE ai_business_director.integration_credential_envelopes TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT UPDATE (envelope,expires_at,updated_at) ON TABLE ai_business_director.integration_credential_envelopes TO %I',
        role_name
      );

      EXECUTE format(
        'GRANT SELECT (id,tenant_id,provider,display_name,status,capabilities) ON TABLE ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT INSERT (id,tenant_id,provider,display_name,status,capabilities,created_at) ON TABLE ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT UPDATE (status,connected_at,last_verified_at) ON TABLE ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT INSERT ON TABLE ai_business_director.audit_events TO %I',
        role_name
      );
    END IF;
  END LOOP;
END
$grants$;

-- Fail closed if the writer can access legacy ciphertext or has broad table reads.
DO $verify$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['ai_bd_credential_writer','ai_bd_credential_writer_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      IF has_table_privilege(role_name,'ai_business_director.integration_credential_envelopes','SELECT')
         OR has_table_privilege(role_name,'ai_business_director.integration_instances','SELECT')
         OR has_column_privilege(role_name,'ai_business_director.integration_instances','credential_ciphertext','SELECT')
         OR NOT has_column_privilege(role_name,'ai_business_director.integration_credential_envelopes','envelope','SELECT')
         OR NOT has_column_privilege(role_name,'ai_business_director.integration_instances','status','UPDATE')
         OR NOT has_table_privilege(role_name,'ai_business_director.audit_events','INSERT') THEN
        RAISE EXCEPTION 'Credential writer grants are not least-privilege for role %', role_name;
      END IF;
    END IF;
  END LOOP;
END
$verify$;
