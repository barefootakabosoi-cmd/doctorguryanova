-- A narrow SECURITY DEFINER helper allows application roles to lock an
-- authenticated owner's membership row without granting them UPDATE on
-- tenant_memberships or tenants. All three tables FORCE RLS; explicit subject
-- and tenant checks also bind the helper to the transaction-local identity.

CREATE OR REPLACE FUNCTION ai_business_director.lock_active_owner_membership(
  p_external_subject text,
  p_tenant_id uuid,
  p_owner_id uuid
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ai_business_director, pg_catalog
AS $function$
BEGIN
  PERFORM 1
  FROM ai_business_director.tenant_memberships AS m
  JOIN ai_business_director.owners AS o ON o.id = m.owner_id
  JOIN ai_business_director.tenants AS t ON t.id = m.tenant_id
  WHERE o.external_subject = p_external_subject
    AND p_external_subject = nullif(current_setting('app.actor_subject', true), '')
    AND p_tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    AND m.tenant_id = p_tenant_id
    AND m.owner_id = p_owner_id
    AND m.status = 'active'
    AND m.role = 'owner'
    AND t.status = 'active'
  FOR UPDATE OF m, o, t;

  RETURN FOUND;
END
$function$;

DO $owner_check$
DECLARE
  membership_owner oid;
  membership_owner_name text;
  function_owner oid;
  distinct_table_owners integer;
BEGIN
  SELECT count(DISTINCT relowner) INTO distinct_table_owners
  FROM pg_class
  WHERE oid IN (
    'ai_business_director.tenant_memberships'::regclass,
    'ai_business_director.owners'::regclass,
    'ai_business_director.tenants'::regclass
  );
  IF distinct_table_owners <> 1 THEN
    RAISE EXCEPTION 'membership lock helper requires a shared owner for membership, owner, and tenant tables';
  END IF;

  SELECT relowner, pg_get_userbyid(relowner)
    INTO membership_owner, membership_owner_name
  FROM pg_class
  WHERE oid = 'ai_business_director.tenant_memberships'::regclass;

  -- Neon may grant the migration login membership in the NOLOGIN table-owner
  -- role with INHERIT but SET disabled. ALTER FUNCTION OWNER requires SET ROLE.
  -- Temporarily enable SET for the current migration login, transfer ownership,
  -- then immediately revoke only that SET option. No persistent role elevation remains.
  IF NOT pg_has_role(current_user, membership_owner_name, 'SET') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_auth_members
      WHERE roleid = membership_owner
        AND member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
        AND admin_option
    ) THEN
      RAISE EXCEPTION 'migration login needs ADMIN OPTION on the table-owner role to transfer the lock helper safely';
    END IF;
    EXECUTE format(
      'GRANT %I TO %I WITH SET TRUE GRANTED BY %I',
      membership_owner_name, current_user, current_user
    );
    EXECUTE format(
      'ALTER FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) OWNER TO %I',
      membership_owner_name
    );
    EXECUTE format(
      'REVOKE SET OPTION FOR %I FROM %I GRANTED BY %I',
      membership_owner_name, current_user, current_user
    );
  ELSE
    EXECUTE format(
      'ALTER FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) OWNER TO %I',
      membership_owner_name
    );
  END IF;

  SELECT proowner INTO function_owner
  FROM pg_proc
  WHERE oid = 'ai_business_director.lock_active_owner_membership(text,uuid,uuid)'::regprocedure;

  IF membership_owner IS DISTINCT FROM function_owner THEN
    RAISE EXCEPTION 'membership lock helper must be owned by the tenant_memberships table owner';
  END IF;
END
$owner_check$;


-- SELECT FOR UPDATE is subject to UPDATE RLS policies as well as UPDATE
-- privileges. Add narrowly scoped UPDATE policies for the NOLOGIN table-owner
-- role that owns the SECURITY DEFINER helper. The helper itself performs no
-- UPDATE; these policies only permit locking the current owner's three rows.
DO $lock_policies$
DECLARE
  owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name
  FROM pg_class
  WHERE oid = 'ai_business_director.tenant_memberships'::regclass;

  EXECUTE format(
    'CREATE POLICY ai_bd_membership_lock_update ON ai_business_director.tenant_memberships FOR UPDATE TO %I USING (
       tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid
       AND status = ''active'' AND role = ''owner''
       AND owner_id IN (
         SELECT id FROM ai_business_director.owners
         WHERE external_subject = nullif(current_setting(''app.actor_subject'', true), '''')
       )
     ) WITH CHECK (
       tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid
       AND status = ''active'' AND role = ''owner''
       AND owner_id IN (
         SELECT id FROM ai_business_director.owners
         WHERE external_subject = nullif(current_setting(''app.actor_subject'', true), '''')
       )
     )',
    owner_name
  );

  EXECUTE format(
    'CREATE POLICY ai_bd_owner_lock_update ON ai_business_director.owners FOR UPDATE TO %I
     USING (external_subject = nullif(current_setting(''app.actor_subject'', true), ''''))
     WITH CHECK (external_subject = nullif(current_setting(''app.actor_subject'', true), ''''))',
    owner_name
  );

  EXECUTE format(
    'CREATE POLICY ai_bd_tenant_lock_update ON ai_business_director.tenants FOR UPDATE TO %I
     USING (id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
     WITH CHECK (id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)',
    owner_name
  );
END
$lock_policies$;

REVOKE ALL ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) FROM PUBLIC;


-- Converge both historical credential-writer role names on the same narrow
-- integration-registration and audit permissions. New deployments should use
-- ai_bd_credential_writer; the _app role remains compatible during migration.
DO $integration_grants$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['ai_bd_credential_writer','ai_bd_credential_writer_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'GRANT SELECT (id, tenant_id, provider, display_name, status, capabilities) ON ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT INSERT (id, tenant_id, provider, display_name, status, capabilities, created_at) ON ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format(
        'GRANT UPDATE (status, connected_at, last_verified_at) ON ai_business_director.integration_instances TO %I',
        role_name
      );
      EXECUTE format('GRANT INSERT ON ai_business_director.audit_events TO %I', role_name);
    END IF;
  END LOOP;
END
$integration_grants$;

DO $grants$
DECLARE
  role_name text;
BEGIN
  -- Only credential-writer roles call this lock helper. Do not expose it
  -- to read-only runtime roles: invoking it can acquire row locks.
  FOREACH role_name IN ARRAY ARRAY[
    'ai_bd_credential_writer',
    'ai_bd_credential_writer_app'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) TO %I',
        role_name
      );
    END IF;
  END LOOP;
END
$grants$;
