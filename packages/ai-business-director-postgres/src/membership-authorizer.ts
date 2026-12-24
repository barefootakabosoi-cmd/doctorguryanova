import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { SqlConnection, SqlPool, TenantMembershipAuthorizer } from "./sql";

type MembershipRow = {
  tenant_id: string;
  owner_id: string;
  role: string;
  tenant_status: string;
};

function isMembershipRole(role: string): role is TenantContext["actor"]["type"] {
  return role === "owner" || role === "admin" || role === "operator" || role === "analyst" || role === "viewer";
}

/**
 * Resolves tenant authority exclusively from the authenticated server-side subject.
 * Never accept a tenant ID or role from browser input. The DB self-lookup RLS policy
 * exposes only memberships belonging to app.actor_subject.
 */
export class PostgresTenantMembershipAuthorizer
implements TenantMembershipAuthorizer<TenantContext> {
  constructor(
    private readonly pool: SqlPool,
    private readonly externalSubject: string,
  ) {
    if (!externalSubject.trim()) throw new Error("BUSINESS_DIRECTOR_SUBJECT_REQUIRED");
  }

  async resolveContext(correlationId: string, now = new Date().toISOString()): Promise<TenantContext> {
    const connection = await this.pool.connect();
    let open = false;
    let discard = false;
    try {
      await connection.query("BEGIN");
      open = true;
      await connection.query("SELECT set_config('app.actor_subject', $1, true)", [this.externalSubject]);
      const result = await connection.query<MembershipRow>(
        `SELECT m.tenant_id, m.owner_id, m.role, t.status AS tenant_status
         FROM tenant_memberships m
         JOIN owners o ON o.id = m.owner_id
         JOIN tenants t ON t.id = m.tenant_id
         WHERE o.external_subject = $1
           AND m.status = 'active'
           AND m.role = 'owner'
           AND t.status = 'active'
         ORDER BY m.created_at ASC, m.tenant_id ASC
         LIMIT 2
         FOR SHARE OF m`,
        [this.externalSubject],
      );
      if (result.rows.length !== 1) {
        throw new Error(result.rows.length === 0
          ? "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"
          : "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED");
      }
      const membership = result.rows[0];
      if (!isMembershipRole(membership.role) || membership.role !== "owner") {
        throw new Error("BUSINESS_DIRECTOR_OWNER_ROLE_REQUIRED");
      }
      await connection.query("COMMIT");
      open = false;
      return {
        tenantId: membership.tenant_id as TenantId,
        actor: { type: "owner", id: membership.owner_id },
        correlationId,
        now,
      };
    } catch (error) {
      if (open) {
        try { await connection.query("ROLLBACK"); } catch { discard = true; }
      }
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  async assertActiveMembership(context: TenantContext): Promise<void> {
    const connection = await this.pool.connect();
    let open = false;
    let discard = false;
    try {
      await connection.query("BEGIN");
      open = true;
      await connection.query("SELECT set_config('app.actor_subject', $1, true)", [this.externalSubject]);
      await this.assertMembershipRow(context, connection);
      await connection.query("COMMIT");
      open = false;
    } catch (error) {
      if (open) {
        try { await connection.query("ROLLBACK"); } catch { discard = true; }
      }
      throw error;
    } finally {
      connection.release(discard);
    }
  }

  async assertActiveMembershipInTransaction(context: TenantContext, connection: SqlConnection): Promise<void> {
    await connection.query("SELECT set_config('app.actor_subject', $1, true)", [this.externalSubject]);
    await this.assertMembershipRow(context, connection);
  }

  private async assertMembershipRow(context: TenantContext, connection: SqlConnection): Promise<void> {
    if (context.actor.type !== "owner" || !context.actor.id) {
      throw new Error("BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED");
    }
    const result = await connection.query<MembershipRow>(
      `SELECT m.tenant_id, m.owner_id, m.role, t.status AS tenant_status
       FROM tenant_memberships m
       JOIN owners o ON o.id = m.owner_id
       JOIN tenants t ON t.id = m.tenant_id
       WHERE o.external_subject = $1
         AND m.tenant_id = $2::uuid
         AND m.owner_id = $3::uuid
         AND m.status = 'active'
         AND m.role = 'owner'
         AND t.status = 'active'
       FOR SHARE OF m`,
      [this.externalSubject, context.tenantId, context.actor.id],
    );
    if (result.rows.length !== 1) {
      throw new Error("BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED");
    }
  }
}
