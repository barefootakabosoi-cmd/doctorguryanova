-- A narrow SECURITY DEFINER helper allows application roles to lock an
-- authenticated owner's membership row without granting them UPDATE on
-- tenant_memberships or tenants. RLS remains active (both tables FORCE RLS),
-- and callers must set app.actor_subject/app.tenant_id in their transaction.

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
  function_owner oid;
BEGIN
  SELECT relowner INTO membership_owner
  FROM pg_class
  WHERE oid = 'ai_business_director.tenant_memberships'::regclass;
  SELECT proowner INTO function_owner
  FROM pg_proc
  WHERE oid = 'ai_business_director.lock_active_owner_membership(text,uuid,uuid)'::regprocedure;

  IF membership_owner IS DISTINCT FROM function_owner THEN
    RAISE EXCEPTION 'membership lock helper must be owned by the tenant_memberships table owner';
  END IF;
END
$owner_check$;

REVOKE ALL ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) FROM PUBLIC;

DO $grants$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY[
    'ai_bd_runtime_readonly',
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
