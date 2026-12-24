import { createPostgresJsPool } from "./postgres-js-pool";
import type { SqlPool } from "../../../packages/ai-business-director-postgres/src/sql";

let runtimePool: SqlPool | undefined;
let bootstrapPool: SqlPool | undefined;

function createPool(connectionString: string, max: number): SqlPool {
  return createPostgresJsPool(connectionString, {
    max,
    connect_timeout: 5,
    idle_timeout: 5,
    prepare: false,
  }).pool;
}

function getRuntimePool(): SqlPool {
  if (runtimePool) return runtimePool;
  // Fail closed: the Business Director must never inherit the site's generic
  // database credential, which may have broader privileges or production scope.
  const connectionString = process.env.AI_BD_RUNTIME_DATABASE_URL;
  if (!connectionString || !connectionString.trim()) {
    throw new Error("BUSINESS_DIRECTOR_RUNTIME_DATABASE_URL_NOT_CONFIGURED");
  }
  runtimePool = createPool(connectionString, 2);
  return runtimePool;
}

/**
 * Bootstrap uses a separate, explicitly provisioned credential. Never fall
 * back to the ordinary runtime DATABASE_URL: it must be a dedicated one-time
 * bootstrap/migration role with narrowly scoped DDL/DML grants.
 */
export function getBusinessDirectorBootstrapPool(): SqlPool {
  if (bootstrapPool) return bootstrapPool;
  const connectionString = process.env.AI_BD_BOOTSTRAP_DATABASE_URL;
  if (!connectionString || !connectionString.trim()) throw new Error("BUSINESS_DIRECTOR_BOOTSTRAP_DATABASE_URL_NOT_CONFIGURED");
  bootstrapPool = createPool(connectionString, 1);
  return bootstrapPool;
}

/** Read-only connectivity and migration-ledger probe. Never applies migrations or creates a tenant. */
export async function checkBusinessDirectorDatabase(): Promise<{ migrationsApplied: boolean; migrationCount: number }> {
  const connection = await getRuntimePool().connect();
  try {
    const result = await connection.query<{ director_database_ready: number }>(
      "SELECT 1 AS director_database_ready",
    );
    if (result.rows[0]?.director_database_ready !== 1) {
      throw new Error("DATABASE_HEALTHCHECK_FAILED");
    }

    const ledger = await connection.query<{ ledger_exists: boolean }>(
      "SELECT to_regclass('ai_business_director.ai_business_director_schema_migrations') IS NOT NULL AS ledger_exists",
    );
    if (!ledger.rows[0]?.ledger_exists) return { migrationsApplied: false, migrationCount: 0 };

    const migrations = await connection.query<{ migration_count: number | string }>(
      "SELECT count(*)::int AS migration_count FROM ai_business_director_schema_migrations",
    );
    const migrationCount = Number(migrations.rows[0]?.migration_count ?? 0);
    return { migrationsApplied: migrationCount >= 14, migrationCount };
  } finally {
    connection.release();
  }
}

/** Server-only access to the restricted runtime pool; never expose credentials. */
export function getBusinessDirectorRuntimePool(): SqlPool {
  return getRuntimePool();
}
