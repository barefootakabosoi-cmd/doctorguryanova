import { createPostgresJsPool } from "./postgres-js-pool";
import type { SqlPool } from "../../../packages/ai-business-director-postgres/src/sql";

let pool: SqlPool | undefined;

function getDatabasePool(): SqlPool {
  if (pool) return pool;

  const connectionString = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
  ].find((value) => typeof value === "string" && value.trim().length > 0);

  if (!connectionString) {
    throw new Error("DATABASE_URL_NOT_CONFIGURED");
  }

  pool = createPostgresJsPool(connectionString, {
    max: 2,
    connect_timeout: 5,
    idle_timeout: 5,
    prepare: false,
  }).pool;

  return pool;
}

/**
 * Read-only connectivity probe. This intentionally does not run migrations,
 * create tenants, or inspect business/patient data. It exercises the same
 * transaction-capable SQL adapter used by the tenant persistence layer.
 */
export async function checkBusinessDirectorDatabase(): Promise<void> {
  const connection = await getDatabasePool().connect();
  try {
    const result = await connection.query<{ director_database_ready: number }>(
      "SELECT 1 AS director_database_ready",
    );

    if (result.rows[0]?.director_database_ready !== 1) {
      throw new Error("DATABASE_HEALTHCHECK_FAILED");
    }
  } finally {
    connection.release();
  }
}
