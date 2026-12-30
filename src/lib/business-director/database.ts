import { createPostgresJsPool } from "./postgres-js-pool";
import type { SqlPool } from "../../../packages/ai-business-director-postgres/src/sql";

let runtimePool: SqlPool | undefined;
let bootstrapPool: SqlPool | undefined;
let profileWriterPool: SqlPool | undefined;
let credentialWriterPool: SqlPool | undefined;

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

    const expectedMigrationIds = [
      "001_initial_tenant_schema.sql",
      "002_budget_ledger_and_audit_guards.sql",
      "003_policy_budget_binding.sql",
      "004_financial_currency_and_idempotency_constraints.sql",
      "005_tenant_execution_control.sql",
      "006_budget_policy_attribution.sql",
      "007_integration_lifecycle.sql",
      "008_opportunities_and_forecast_evidence.sql",
      "009_business_cycle_history.sql",
      "010_durable_jobs.sql",
      "011_memory_retention_guards.sql",
      "012_membership_self_lookup.sql",
      "013_owner_self_lookup.sql",
      "014_tenant_self_lookup.sql",
      "015_integration_credential_envelopes.sql",
      "016_gigachat_integration_registration.sql",
      "017_owner_membership_lock.sql",
      "018_oauth_client_credentials_purpose.sql",
      "019_remove_unused_integration_lifecycle_table.sql",
      "020_owner_budget_controls.sql",
      "021_credential_writer_runtime_access.sql",
    ];
    const migrations = await connection.query<{ migration_id: string }>(
      "SELECT migration_id FROM ai_business_director_schema_migrations ORDER BY migration_id",
    );
    const actualMigrationIds = migrations.rows.map(row => row.migration_id);
    const migrationCount = actualMigrationIds.length;
    const migrationsApplied = migrationCount === expectedMigrationIds.length
      && expectedMigrationIds.every((migrationId, index) => actualMigrationIds[index] === migrationId);
    return { migrationsApplied, migrationCount };
  } finally {
    connection.release();
  }
}

/** Dedicated profile-writer credential. It may update only aggregate Business Profile fields. */
export function getBusinessDirectorProfileWriterPool(): SqlPool {
  if (profileWriterPool) return profileWriterPool;
  const connectionString = process.env.AI_BD_PROFILE_WRITER_DATABASE_URL;
  if (!connectionString || !connectionString.trim()) {
    throw new Error("BUSINESS_DIRECTOR_PROFILE_WRITER_DATABASE_URL_NOT_CONFIGURED");
  }
  profileWriterPool = createPool(connectionString, 1);
  return profileWriterPool;
}

/** Server-only access to the restricted runtime pool; never expose credentials. */
export function getBusinessDirectorRuntimePool(): SqlPool {
  return getRuntimePool();
}


/** Dedicated credential-vault writer. Plaintext provider keys never use the general runtime or profile writer pool. */
export function getBusinessDirectorCredentialWriterPool(): SqlPool {
  if (credentialWriterPool) return credentialWriterPool;
  const connectionString = process.env.AI_BD_CREDENTIAL_WRITER_DATABASE_URL;
  if (!connectionString || !connectionString.trim()) {
    throw new Error("BUSINESS_DIRECTOR_CREDENTIAL_WRITER_DATABASE_URL_NOT_CONFIGURED");
  }
  credentialWriterPool = createPool(connectionString, 1);
  return credentialWriterPool;
}
