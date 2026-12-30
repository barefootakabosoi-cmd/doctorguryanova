import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantMembershipAuthorizer, SqlConnection, SqlPool } from "./sql";
import { PostgresCredentialEnvelopeStore } from "./credential-envelopes";

/**
 * Dedicated credential-writer boundary. Its pool must use a dedicated credential
 * writer role, never the read-only application pool. Membership is authenticated
 * and locked inside the same transaction before any protected read or write.
 */
export class PostgresCredentialWriterUnitOfWork {
  constructor(
    private readonly pool: SqlPool,
    private readonly membership: TenantMembershipAuthorizer<TenantContext>,
  ) {}

  async run<T>(
    context: TenantContext,
    callback: (store: PostgresCredentialEnvelopeStore, connection: SqlConnection) => Promise<T>,
    onStage?: (stage: string) => void,
  ): Promise<T> {
    onStage?.("credential_writer_connect");
    const connection = await this.pool.connect();
    let open = false;
    let discard = false;
    try {
      onStage?.("credential_writer_begin");
      await connection.query("BEGIN");
      open = true;
      onStage?.("credential_writer_tenant_context");
      await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      onStage?.("credential_writer_membership_lock");
      await this.membership.assertActiveMembershipInTransaction(context, connection);
      onStage?.("credential_writer_callback");
      // The callback receives the transaction-bound connection so integration registration,
      // encrypted envelope persistence, and audit append can commit or roll back together.
      const result = await callback(new PostgresCredentialEnvelopeStore(connection), connection);
      onStage?.("credential_writer_commit");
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
