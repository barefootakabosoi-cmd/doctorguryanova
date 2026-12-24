-- Allow a trusted authenticated owner to discover only their own active tenant memberships
-- before app.tenant_id is known. The actor subject is set by server code, never by a request field.
-- Existing tenant_isolation remains in force; this policy adds a narrowly scoped self-lookup.
CREATE POLICY tenant_membership_self_lookup
ON tenant_memberships
FOR SELECT
USING (
  status = 'active'
  AND role = 'owner'
  AND owner_id IN (
    SELECT id FROM owners
    WHERE external_subject = nullif(current_setting('app.actor_subject', true), '')
  )
);
