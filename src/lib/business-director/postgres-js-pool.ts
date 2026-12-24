import type postgres from "postgres";
import type { SqlConnection, SqlPool, SqlQueryResult } from "../../../packages/ai-business-director-postgres/src/sql";

type PostgresClient = ReturnType<typeof postgres>;
type ReservedConnection = {
  unsafe(
    query: string,
    parameters?: unknown[],
  ): Promise<Array<Record<string, unknown>> & { count?: number }>;
  release(): void;
};

/**
 * Adapts postgres.js to the portable node-postgres-like SQL port.
 *
 * A reserved postgres.js connection is pinned for the lifetime of one
 * SqlConnection. Callers must release it in finally (the TenantUnitOfWork
 * already does this). Values are always passed separately from SQL text.
 */
export class PostgresJsPool implements SqlPool {
  constructor(private readonly client: PostgresClient) {}

  async connect(): Promise<SqlConnection> {
    const reserved = await this.client.reserve() as unknown as ReservedConnection;
    let released = false;

    return {
      query: async <Row = Record<string, unknown>>(
        text: string,
        values: readonly unknown[] = [],
      ): Promise<SqlQueryResult<Row>> => {
        if (released) {
          throw new Error("POSTGRES_CONNECTION_ALREADY_RELEASED");
        }

        const result = await reserved.unsafe(text, [...values]);
        return {
          rows: result as unknown as Row[],
          rowCount: typeof result.count === "number" ? result.count : result.length,
        };
      },
      release: () => {
        if (released) return;
        released = true;
        reserved.release();
      },
    };
  }
}

/** Build the shared postgres.js client and its transaction-capable SQL adapter. */
export function createPostgresJsPool(
  connectionString: string,
  options: Parameters<typeof import("postgres").default>[1] = {},
): { client: PostgresClient; pool: PostgresJsPool } {
  if (!connectionString.trim()) {
    throw new Error("DATABASE_URL_NOT_CONFIGURED");
  }

  const client = (require("postgres") as typeof import("postgres").default)(
    connectionString,
    {
      max: 4,
      connect_timeout: 5,
      idle_timeout: 10,
      prepare: false,
      ...options,
    },
  );

  return { client, pool: new PostgresJsPool(client) };
}
