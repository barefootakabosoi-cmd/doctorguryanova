import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { PostgresJsPool } from "./postgres-js-pool";

const connectionString = process.env.AI_BD_TEST_DATABASE_URL;
const integration = describe.skipIf(!connectionString);

integration("PostgresJsPool integration", () => {
  let client: ReturnType<typeof postgres>;
  let pool: PostgresJsPool;

  beforeAll(() => {
    client = postgres(connectionString!, {
      max: 2,
      connect_timeout: 5,
      idle_timeout: 5,
      prepare: false,
    });
    pool = new PostgresJsPool(client);
  });

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it("pins a connection and executes parameterized statements in a transaction", async () => {
    const connection = await pool.connect();
    try {
      await connection.query("BEGIN");
      const result = await connection.query<{ tenant_id: string }>(
        "SELECT set_config('app.tenant_id', $1, true) AS tenant_id",
        ["00000000-0000-0000-0000-000000000123"],
      );
      expect(result.rows[0]?.tenant_id).toBe("00000000-0000-0000-0000-000000000123");
      expect(result.rowCount).toBe(1);
      await connection.query("ROLLBACK");
    } finally {
      connection.release();
      connection.release();
    }
  });

  it("rejects queries after release", async () => {
    const connection = await pool.connect();
    connection.release();
    await expect(connection.query("SELECT 1")).rejects.toThrow("POSTGRES_CONNECTION_ALREADY_RELEASED");
  });
});
