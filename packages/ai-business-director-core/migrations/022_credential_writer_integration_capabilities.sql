-- The Metrika import and credential-registration routes refresh the safe
-- capability descriptor when reusing an existing disconnected integration.
-- Keep this as a column-scoped UPDATE under the existing forced tenant RLS.
DO $grants$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['ai_bd_credential_writer','ai_bd_credential_writer_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'GRANT UPDATE (capabilities) ON TABLE ai_business_director.integration_instances TO %I',
        role_name
      );
    END IF;
  END LOOP;
END
$grants$;

DO $verify$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['ai_bd_credential_writer','ai_bd_credential_writer_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      IF NOT has_column_privilege(role_name,'ai_business_director.integration_instances','capabilities','UPDATE')
         OR has_table_privilege(role_name,'ai_business_director.integration_instances','UPDATE') THEN
        RAISE EXCEPTION 'Credential writer capability refresh grant is not least-privilege for role %', role_name;
      END IF;
    END IF;
  END LOOP;
END
$verify$;
