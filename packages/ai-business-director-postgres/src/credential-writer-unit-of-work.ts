import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantMembershipAuthorizer, SqlConnection, SqlPool } from "./sql";
import { PostgresCredentialEnvelopeStore } from "./credential-envelopes";

/**
 * Dedicated credential-writer boundary. Its pool must use ai_bd_credential_writer,
 * never the read-only application pool. Membership is authenticated and locked
 * again inside the same transaction before any envelope access.
 */
export class PostgresCredentialWriterUnitOfWork {
  constructor(
    private readonly pool: SqlPool,
    private readonly membership: TenantMembershipAuthorizer<TenantContext>,
  ) {}

  async run<T>(context: TenantContext, callback: (store: PostgresCredentialEnvelopeStore, connection: SqlConnection) => Promise<T>): Promise<T> {
    await this.membership.assertActiveMembership(context);
    const connection = await this.pool.connect();
    let open = false;
    let discard = false;
    try {
      await connection.query("BEGIN");
      open = true;
      await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await this.membership.assertActiveMembershipInTransaction(context, connection);
      // The callback receives the transaction-bound connection so integration registration,
      // encrypted envelope persistence, and audit append can commit or roll back together.
      const result = await callback(new PostgresCredentialEnvelopeStore(connection), connection);
      await connection.query("COMMIT");
      open = false;
      return result;
    } catch (error) {
      if (open) {
        try { await connection.query("ROLLBACK"); } catch { discard = true; }
      }
      throw error;
    } finally {
      connection.release(discard);
    }
  }
}
