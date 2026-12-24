/**
 * Minimal node-postgres-compatible interfaces. The portable core does not
 * depend on a PostgreSQL driver; the host supplies a Pool implementation.
 */
export interface SqlQueryResult<Row> {
  rows: Row[];
  rowCount: number | null;
}

export interface SqlConnection {
  query<Row = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<SqlQueryResult<Row>>;
  /** Pass an error/true to discard a broken pooled connection. */
  release(error?: Error | boolean): void;
}

export interface SqlPool {
  connect(): Promise<SqlConnection>;
}

export interface TenantMembershipAuthorizer<Context> {
  /**
   * Must authenticate the actor and verify active membership using a trusted
   * identity source. Never derive authority from browser-supplied tenant IDs.
   */
  assertActiveMembership(context: Context): Promise<void>;
  /**
   * Revalidate and lock the active membership/tenant authorization inside the
   * tenant transaction. The implementation must hold a row lock until commit
   * so a concurrent revocation cannot race a protected operation.
   */
  assertActiveMembershipInTransaction(context: Context, connection: SqlConnection): Promise<void>;
}
