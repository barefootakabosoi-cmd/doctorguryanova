-- Owner identity records are global identifiers, but runtime users must only
-- discover their own owner row. Membership self-lookup in migration 012 depends
-- on this narrow policy and must not expose other owners to the runtime role.
ALTER TABLE owners ENABLE ROW LEVEL SECURITY;
ALTER TABLE owners FORCE ROW LEVEL SECURITY;

CREATE POLICY owner_self_lookup
ON owners
FOR SELECT
USING (
  external_subject = nullif(current_setting('app.actor_subject', true), '')
);
