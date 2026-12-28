import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  PostgresTenantMembershipAuthorizer,
  PostgresCredentialWriterUnitOfWork,
  PostgresTenantCredentialVault,
} from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

type SafeDatabaseDiagnostic = {
  sqlState?: string;
  constraint?: string;
  schema?: string;
  table?: string;
  column?: string;
};

/** Extract only PostgreSQL's structured, non-value diagnostic fields.
 * Some pool/driver adapters wrap the native PostgreSQL error in `cause`;
 * walk a short cause chain so SQLSTATE and constraint metadata are not lost.
 * Never log message/detail/hint/query/parameters or arbitrary object fields.
 */
function getSafeDatabaseDiagnostic(error: unknown): SafeDatabaseDiagnostic {
  const safeName = (input: unknown): string | undefined =>
    typeof input === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(input) ? input : undefined;
  let current: unknown = error;
  let sqlState: string | undefined;
  let constraint: string | undefined;
  let schema: string | undefined;
  let table: string | undefined;
  let column: string | undefined;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth += 1) {
    const value = current as Record<string, unknown>;
    if (!sqlState && typeof value.code === "string" && /^[0-9A-Z]{5}$/.test(value.code)) sqlState = value.code;
    // postgres.js exposes PostgreSQL diagnostic identifiers with *_name
    // suffixes (constraint_name, schema_name, table_name, column_name).
    // Keep node-postgres aliases too; never inspect message/detail/parameters.
    constraint ??= safeName(value.constraint) ?? safeName(value.constraint_name);
    schema ??= safeName(value.schema) ?? safeName(value.schema_name);
    table ??= safeName(value.table) ?? safeName(value.table_name);
    column ??= safeName(value.column) ?? safeName(value.column_name);
    current = value.cause;
  }
  return {
    ...(sqlState ? { sqlState } : {}),
    ...(constraint ? { constraint } : {}),
    ...(schema ? { schema } : {}),
    ...(table ? { table } : {}),
    ...(column ? { column } : {}),
  };
}

/**
 * Creates (or reuses) a disconnected GigaChat integration, then stores the
 * owner-supplied Authorization Key in the tenant vault. It does not claim the
 * provider is connected until the separate read-only verification succeeds.
 */
export async function POST(request: NextRequest) {
  let diagnosticStage = "owner_context";
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "INVALID_CONTENT_TYPE" }, { status: 415, headers: noStore });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 40_000) {
    return NextResponse.json({ error: "REQUEST_TOO_LARGE" }, { status: 413, headers: noStore });
  }

  try {
    diagnosticStage = "request_validation";
    const body = await request.json() as Record<string, unknown>;
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey || apiKey.length > 32_768 || /[\r\n]/.test(apiKey)) {
      return NextResponse.json({ error: "INVALID_PROVIDER_KEY" }, { status: 422, headers: noStore });
    }

    diagnosticStage = "provider_configuration";
    const provider = process.env.AI_BD_DISCOVERY_PROVIDER?.trim() || "gigachat";
    if (provider !== "gigachat") {
      return NextResponse.json({ error: "UNSUPPORTED_PROVIDER" }, { status: 503, headers: noStore });
    }
    diagnosticStage = "credential_key_validation";
    const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
    const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
    if (!keyId || !keyBase64) {
      return NextResponse.json({ error: "DISCOVERY_VAULT_NOT_CONFIGURED", stage: diagnosticStage }, { status: 503, headers: noStore });
    }
    const validBase64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64);
    let encryptionKeyBytes = 0;
    if (validBase64) {
      try { encryptionKeyBytes = atob(keyBase64).length; } catch { encryptionKeyBytes = 0; }
    }
    if (!/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) || !validBase64 || encryptionKeyBytes !== 32) {
      return NextResponse.json({ error: "CREDENTIAL_ENCRYPTION_KEY_INVALID", stage: diagnosticStage }, { status: 503, headers: noStore });
    }

    const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
    diagnosticStage = "runtime_context";
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);

    // Registration uses the dedicated credential-writer role. Its migration
    // grants are restricted to integration identity columns and connection state.
    diagnosticStage = "credential_writer_database";
    const pool = getBusinessDirectorCredentialWriterPool();
    const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
    diagnosticStage = "credential_writer_membership";
    await membership.assertActiveMembership(context);
    diagnosticStage = "integration_registration";
    const connection = await pool.connect();
    let transactionOpen = false;
    let discard = false;
    let integration: { id: string; status: string; capabilities: unknown } | undefined;
    try {
      await connection.query("BEGIN");
      transactionOpen = true;
      await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context, connection);

      await connection.query(
        `INSERT INTO ai_business_director.integration_instances
          (id, tenant_id, provider, display_name, status, capabilities, created_at)
         VALUES ($1, $2::uuid, $3, $4, 'disconnected', $5::jsonb, now())
         ON CONFLICT (tenant_id, provider, display_name) DO NOTHING`,
        [
          randomUUID(),
          context.tenantId,
          provider,
          "GigaChat",
          JSON.stringify([{
            key: "model.generate",
            mode: "read",
            description: "Generate structured business analysis using the owner's approved model budget.",
            requiresApproval: true,
            supportsIdempotency: false,
            supportsVerification: false,
          }]),
        ],
      );
      const selected = await connection.query<{ id: string; status: string; capabilities: unknown }>(
        `SELECT id, status, capabilities
         FROM ai_business_director.integration_instances
         WHERE tenant_id = $1::uuid AND provider = $2 AND display_name = $3
         LIMIT 1`,
        [context.tenantId, provider, "GigaChat"],
      );
      integration = selected.rows[0];
      if (!integration) throw new Error("DISCOVERY_INTEGRATION_REGISTRATION_FAILED");
      const capabilities = Array.isArray(integration.capabilities)
        ? integration.capabilities
        : typeof integration.capabilities === "string"
          ? JSON.parse(integration.capabilities) as unknown
          : [];
      if (!Array.isArray(capabilities) || !capabilities.some((item) =>
        item && typeof item === "object" && (item as Record<string, unknown>).key === "model.generate"
      )) {
        throw new Error("DISCOVERY_INTEGRATION_CAPABILITY_MISMATCH");
      }
      // A replacement key invalidates the previous connection verification.
      await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status = 'disconnected', connected_at = NULL, last_verified_at = NULL
         WHERE id = $1::uuid AND tenant_id = $2::uuid`,
        [integration.id, context.tenantId],
      );
      await connection.query("COMMIT");
      transactionOpen = false;
    } catch (error) {
      if (transactionOpen) {
        try { await connection.query("ROLLBACK"); } catch { discard = true; }
      }
      throw error;
    } finally {
      connection.release(discard);
    }

    diagnosticStage = "credential_vault_transaction";
    const vault = new PostgresTenantCredentialVault(
      new PostgresCredentialWriterUnitOfWork(pool, membership),
      context,
      { keyId, keyBase64 },
    );
    await vault.storeApiKey({
      tenantId: context.tenantId,
      integrationId: integration.id as import("../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
      provider,
      apiKey,
    }, stage => { diagnosticStage = stage; });

    // Append a redacted audit record; never include the key or its fingerprint.
    diagnosticStage = "credential_audit_write";
    await membership.assertActiveMembership(context);
    const auditConnection = await pool.connect();
    let auditOpen = false;
    let discardAuditConnection = false;
    try {
      await auditConnection.query("BEGIN");
      auditOpen = true;
      await auditConnection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await membership.assertActiveMembershipInTransaction(context, auditConnection);
      await auditConnection.query(
        `INSERT INTO ai_business_director.audit_events
          (id, tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id, occurred_at)
         VALUES ($1, $2::uuid, 'owner', $3, 'integration.provider_key_saved', 'integration', $4, $5, $6, now())`,
        [randomUUID(), context.tenantId, context.actor.id ?? null, integration.id,
          "GigaChat Authorization Key encrypted and stored; provider verification pending.", correlationId],
      );
      await auditConnection.query("COMMIT");
      auditOpen = false;
    } catch (error) {
      if (auditOpen) {
        try { await auditConnection.query("ROLLBACK"); } catch { discardAuditConnection = true; }
      }
      // The encrypted envelope is already committed. Do not report the key as
      // unsaved or invite duplicate submissions merely because audit append failed.
      console.error("[business-director] provider key audit append failed", {
        stage: diagnosticStage,
        errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
        correlationId,
      });
    } finally {
      auditConnection.release(discardAuditConnection);
    }

    return NextResponse.json({
      status: "stored",
      provider,
      connection: "verification_required",
    }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409
        : message === "INVALID_PROVIDER_KEY" ? 422
          : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : message === "DISCOVERY_INTEGRATION_CAPABILITY_MISMATCH" ? "INTEGRATION_CAPABILITY_MISMATCH"
          : message === "DISCOVERY_INTEGRATION_REGISTRATION_FAILED" ? "INTEGRATION_REGISTRATION_FAILED"
            : message === "credential_vault_tenant_authorization_failed" ? "CREDENTIAL_WRITER_AUTHORIZATION_FAILED"
              : diagnosticStage === "credential_writer_database" ? "CREDENTIAL_WRITER_DATABASE_UNAVAILABLE"
                : diagnosticStage === "credential_writer_membership" ? "CREDENTIAL_WRITER_AUTHORIZATION_FAILED"
                  : diagnosticStage === "credential_vault_membership" ? "CREDENTIAL_WRITER_AUTHORIZATION_FAILED"
                    : diagnosticStage === "credential_encrypt" ? "CREDENTIAL_ENCRYPTION_FAILED"
                    : diagnosticStage === "credential_envelope_write" ? "CREDENTIAL_ENVELOPE_WRITE_FAILED"
                      : diagnosticStage === "credential_audit_write" ? "CREDENTIAL_AUDIT_WRITE_FAILED"
                        : "CREDENTIAL_SAVE_FAILED";
    const databaseDiagnostic = getSafeDatabaseDiagnostic(error);
    const envelopeValidationFailures = error && typeof error === "object" &&
      Array.isArray((error as Record<string, unknown>).envelopeValidationFailures)
      ? ((error as Record<string, unknown>).envelopeValidationFailures as unknown[])
          .filter((field): field is string =>
            typeof field === "string" &&
            ["object", "required_fields", "version", "algorithm", "aadVersion",
              "iv_length", "ciphertext_length", "keyId_length"].includes(field))
      : undefined;
    console.error("[business-director] provider key save failed", {
      code, stage: diagnosticStage,
      errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
      ...databaseDiagnostic,
      ...(envelopeValidationFailures?.length ? { envelopeValidationFailures } : {}),
      correlationId: request.headers.get("x-correlation-id")?.slice(0, 120) ?? "unassigned",
    });
    return NextResponse.json({ error: code, stage: diagnosticStage }, { status, headers: noStore });
  }
}
