import type { IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type {
  IntegrationLifecycleRecord, IntegrationLifecycleStore, LifecycleAuditEvent,
} from "../../ai-business-director-integration-lifecycle/src/lifecycle";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;

function stringValue(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error("Database returned invalid " + field + ".");
  return value;
}
function timestamp(value: unknown, field: string): string {
  const date = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) throw new Error("Database returned invalid " + field + ".");
  return date.toISOString();
}
function stringArray(value: unknown, field: string): string[] {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    throw new Error("Database returned invalid " + field + ".");
  }
  return parsed;
}
function optionalTimestamp(value: unknown, field: string): string | undefined {
  return value === null || value === undefined ? undefined : timestamp(value, field);
}
function safeErrorCode(value: string | undefined): string | null {
  if (value === undefined) return null;
  if (!/^[a-z0-9_.-]{1,64}$/.test(value)) throw new Error("Lifecycle error codes must be short, redacted identifiers.");
  return value;
}
function mapRecord(row: Row): IntegrationLifecycleRecord {
  return {
    tenantId: stringValue(row.tenant_id, "tenant ID") as TenantId,
    integrationId: stringValue(row.integration_id, "integration ID") as IntegrationId,
    provider: stringValue(row.provider, "provider"),
    state: stringValue(row.state, "lifecycle state") as IntegrationLifecycleRecord["state"],
    requestedCapabilities: stringArray(row.requested_capabilities, "requested capabilities"),
    requestedScopes: stringArray(row.requested_scopes, "requested scopes"),
    grantedScopes: stringArray(row.granted_scopes, "granted scopes"),
    ...(row.owner_approved_at ? { ownerApprovedAt: timestamp(row.owner_approved_at, "owner approval timestamp") } : {}),
    ...(row.authorization_started_at ? { authorizationStartedAt: timestamp(row.authorization_started_at, "authorization timestamp") } : {}),
    ...(row.connected_at ? { connectedAt: timestamp(row.connected_at, "connected timestamp") } : {}),
    ...(row.last_successful_check_at ? { lastSuccessfulCheckAt: timestamp(row.last_successful_check_at, "successful check timestamp") } : {}),
    ...(row.last_failed_check_at ? { lastFailedCheckAt: timestamp(row.last_failed_check_at, "failed check timestamp") } : {}),
    ...(row.credential_expires_at ? { credentialExpiresAt: timestamp(row.credential_expires_at, "credential expiry") } : {}),
    ...(row.last_safe_error_code ? { lastSafeErrorCode: stringValue(row.last_safe_error_code, "safe error code") } : {}),
    version: Number(row.version),
    updatedAt: timestamp(row.updated_at, "updated timestamp"),
  };
}

/**
 * Must be constructed with the transaction-bound connection created by
 * PostgresTenantUnitOfWork. RLS context and membership lock are then inherited.
 */
export class PostgresIntegrationLifecycleStore implements IntegrationLifecycleStore {
  constructor(private readonly connection: SqlConnection) {}

  async get(ctx: TenantContext, integrationId: IntegrationId): Promise<IntegrationLifecycleRecord | null> {
    const result = await this.connection.query<Row>(
      `SELECT * FROM integration_connection_lifecycle
       WHERE tenant_id = $1 AND integration_id = $2 LIMIT 1`,
      [ctx.tenantId, integrationId],
    );
    return result.rows[0] ? mapRecord(result.rows[0]) : null;
  }

  async transact<T>(
    ctx: TenantContext,
    integrationId: IntegrationId,
    operation: (current: IntegrationLifecycleRecord | null) => {
      next: IntegrationLifecycleRecord; result: T; audit: LifecycleAuditEvent;
    },
  ): Promise<T> {
    // Serialize first-time inserts too: SELECT FOR UPDATE cannot lock a row that does not exist.
    await this.connection.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1 || ':' || $2, 0))",
      [ctx.tenantId, integrationId],
    );
    const selected = await this.connection.query<Row>(
      `SELECT * FROM integration_connection_lifecycle
       WHERE tenant_id = $1 AND integration_id = $2
       LIMIT 1 FOR UPDATE`,
      [ctx.tenantId, integrationId],
    );
    const current = selected.rows[0] ? mapRecord(selected.rows[0]) : null;
    const outcome = operation(current);
    const next = outcome.next;
    if (next.tenantId !== ctx.tenantId || next.integrationId !== integrationId ||
        outcome.audit.tenantId !== ctx.tenantId || outcome.audit.integrationId !== integrationId) {
      throw new Error("Cross-tenant integration lifecycle write rejected.");
    }
    const errorCode = safeErrorCode(next.lastSafeErrorCode);
    const values = [
      next.tenantId, next.integrationId, next.provider, next.state,
      JSON.stringify(next.requestedCapabilities), JSON.stringify(next.requestedScopes),
      JSON.stringify(next.grantedScopes), next.ownerApprovedAt ?? null,
      next.authorizationStartedAt ?? null, next.connectedAt ?? null,
      next.lastSuccessfulCheckAt ?? null, next.lastFailedCheckAt ?? null,
      next.credentialExpiresAt ?? null, errorCode, next.version, next.updatedAt,
    ];
    if (current) {
      const updated = await this.connection.query(
        `UPDATE integration_connection_lifecycle SET
           provider=$3, state=$4, requested_capabilities=$5::jsonb,
           requested_scopes=$6::jsonb, granted_scopes=$7::jsonb,
           owner_approved_at=$8::timestamptz, authorization_started_at=$9::timestamptz,
           connected_at=$10::timestamptz, last_successful_check_at=$11::timestamptz,
           last_failed_check_at=$12::timestamptz, credential_expires_at=$13::timestamptz,
           last_safe_error_code=$14, version=$15, updated_at=$16::timestamptz
         WHERE tenant_id=$1 AND integration_id=$2 AND version=$17`,
        [...values, current.version],
      );
      if (updated.rowCount !== 1) throw new Error("Integration lifecycle version conflict.");
    } else {
      await this.connection.query(
        `INSERT INTO integration_connection_lifecycle
          (tenant_id,integration_id,provider,state,requested_capabilities,requested_scopes,
           granted_scopes,owner_approved_at,authorization_started_at,connected_at,
           last_successful_check_at,last_failed_check_at,credential_expires_at,
           last_safe_error_code,version,updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8::timestamptz,
           $9::timestamptz,$10::timestamptz,$11::timestamptz,$12::timestamptz,
           $13::timestamptz,$14,$15,$16::timestamptz)`,
        values,
      );
    }
    const audit = outcome.audit;
    if (audit.safeSummary.length > 500 || /bearer\s|token\s*=|secret\s*=|password\s*=|api[_-]?key\s*=/i.test(audit.safeSummary)) {
      throw new Error("Lifecycle audit summary must be short and credential-redacted.");
    }
    await this.connection.query(
      `INSERT INTO audit_events
        (tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at)
       VALUES ($1,$2,$3,$4,'integration_lifecycle',$5,$6,$7,$8::timestamptz)`,
      [ctx.tenantId, ctx.actor.type, ctx.actor.id ?? null, audit.eventType, integrationId, audit.safeSummary, ctx.correlationId, audit.occurredAt],
    );
    return outcome.result;
  }
}
