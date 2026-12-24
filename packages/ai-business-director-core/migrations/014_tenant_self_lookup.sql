-- Before app.tenant_id is known, the server must discover only tenants
-- where the authenticated subject has an active owner membership.
-- Policies on tenant_memberships (012) and owners (013) constrain this subquery
-- to the current subject, so it cannot enumerate other businesses.
CREATE POLICY tenant_owner_self_lookup
ON tenants
FOR SELECT
USING (
  id IN (
    SELECT m.tenant_id
    FROM tenant_memberships m
    JOIN owners o ON o.id = m.owner_id
    WHERE o.external_subject = nullif(current_setting('app.actor_subject', true), '')
      AND m.status = 'active'
      AND m.role = 'owner'
  )
);
