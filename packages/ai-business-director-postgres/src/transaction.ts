import type { TenantContext, TenantUnitOfWork, TenantRepositories } from "../../ai-business-director-core/src/ports";
import type { SqlConnection, SqlPool, TenantMembershipAuthorizer } from "./sql";

export type TenantRepositoryFactory = (
  connection: SqlConnection,
  context: TenantContext,
) => TenantRepositories;

/**
 * PostgreSQL transaction boundary for one authenticated tenant operation.
 *
 * Membership is checked by a trusted server-side authorizer before opening the
 * tenant transaction. RLS context is then set transaction-locally, so pooled
 * connections cannot leak tenant state to the next request.
 */
export class PostgresTenantUnitOfWork implements TenantUnitOfWork {
  constructor(
    private readonly pool: SqlPool,
    private readonly membership: TenantMembershipAuthorizer<TenantContext>,
    private readonly repositoriesFor: TenantRepositoryFactory,
  ) {}

  async run<T>(
    context: TenantContext,
    callback: (repositories: TenantRepositories) => Promise<T>,
  ): Promise<T> {
    return this.runWithConnection(context, (repositories) => callback(repositories));
  }

  /**
   * Same authorization and transaction boundary as run(), additionally exposing
   * the scoped connection to read-only infrastructure such as Owner Console.
   * The connection must never escape the callback.
   */
  async runWithConnection<T>(
    context: TenantContext,
    callback: (repositories: TenantRepositories, connection: SqlConnection) => Promise<T>,
  ): Promise<T> {
    await this.membership.assertActiveMembership(context);

    const connection = await this.pool.connect();
    let transactionOpen = false;
    let discardConnection = false;
    try {
      await connection.query("BEGIN");
      transactionOpen = true;

      await connection.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [context.tenantId],
      );
      await this.membership.assertActiveMembershipInTransaction(context, connection);

      const repositories = this.repositoriesFor(connection, context);
      const result = await callback(repositories, connection);

      await connection.query("COMMIT");
      transactionOpen = false;
      return result;
    } catch (error) {
      if (transactionOpen) {
        try {
          await connection.query("ROLLBACK");
        } catch {
          discardConnection = true;
        }
      }
      throw error;
    } finally {
      connection.release(discardConnection);
    }
  }
}
