import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { SqlConnection, SqlPool, TenantMembershipAuthorizer } from "./sql";

type MembershipRow = {
  tenant_id: string;
  owner_id: string;
  role: string;
};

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
        `SELECT m.tenant_id, m.owner_id, m.role
         FROM tenant_memberships m
         JOIN owners o ON o.id = m.owner_id
         JOIN tenants t ON t.id = m.tenant_id
         WHERE o.external_subject = $1
           AND m.status = 'active'
           AND m.role = 'owner'
           AND t.status = 'active'
         ORDER BY m.created_at ASC, m.tenant_id ASC
         LIMIT 2`,
        [this.externalSubject],
      );
      if (result.rows.length !== 1) {
        throw new Error(result.rows.length === 0
          ? "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"
          : "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED");
      }
      const membership = result.rows[0];
      if (membership.role !== "owner") {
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
      await this.assertActiveMembershipInTransaction(context, connection);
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
    await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
    await connection.query("SELECT set_config('app.actor_subject', $1, true)", [this.externalSubject]);
    await this.assertMembershipRow(context, connection);
  }

  private async assertMembershipRow(context: TenantContext, connection: SqlConnection): Promise<void> {
    if (context.actor.type !== "owner" || !context.actor.id) {
      throw new Error("BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED");
    }
    // The SECURITY DEFINER helper holds row locks without granting this
    // application role UPDATE on membership or tenant records. RLS context
    // is already transaction-local and remains enforced by FORCE RLS.
    const result = await connection.query<{ authorized: boolean }>(
      `SELECT ai_business_director.lock_active_owner_membership($1, $2::uuid, $3::uuid) AS authorized`,
      [this.externalSubject, context.tenantId, context.actor.id],
    );
    if (result.rows.length !== 1 || result.rows[0].authorized !== true) {
      throw new Error("BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED");
    }
  }
}
