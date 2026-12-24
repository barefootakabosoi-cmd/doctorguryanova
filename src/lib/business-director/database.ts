import postgres from "postgres";

type DatabaseClient = ReturnType<typeof postgres>;

let client: DatabaseClient | undefined;

function getDatabaseClient(): DatabaseClient {
  if (client) return client;

  const connectionString = [
    process.env.DATABASE_URL,
    process.env.POSTGRES_PRISMA_URL,
    process.env.POSTGRES_URL,
  ].find((value) => typeof value === "string" && value.trim().length > 0);

  if (!connectionString) {
    throw new Error("DATABASE_URL_NOT_CONFIGURED");
  }

  client = postgres(connectionString, {
    max: 2,
    connect_timeout: 5,
    idle_timeout: 5,
    prepare: false,
  });

  return client;
}

/**
 * Read-only connectivity probe. This intentionally does not run migrations,
 * create tenants, or inspect business/patient data.
 */
export async function checkBusinessDirectorDatabase(): Promise<void> {
  const sql = getDatabaseClient();
  const rows = await sql\`SELECT 1 AS director_database_ready\`;

  if (rows[0]?.director_database_ready !== 1) {
    throw new Error("DATABASE_HEALTHCHECK_FAILED");
  }
}
