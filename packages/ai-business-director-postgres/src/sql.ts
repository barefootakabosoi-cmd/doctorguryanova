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
  release(): void;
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
}
