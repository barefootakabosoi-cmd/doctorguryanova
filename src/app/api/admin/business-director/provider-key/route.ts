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

/**
 * Creates (or reuses) a disconnected GigaChat integration, then stores the
 * owner-supplied Authorization Key in the tenant vault. It does not claim the
 * provider is connected until the separate read-only verification succeeds.
 */
export async function POST(request: NextRequest) {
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
    const body = await request.json() as Record<string, unknown>;
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey || apiKey.length > 32_768 || /[\\r\\n]/.test(apiKey)) {
      return NextResponse.json({ error: "INVALID_PROVIDER_KEY" }, { status: 422, headers: noStore });
    }

    const provider = process.env.AI_BD_DISCOVERY_PROVIDER?.trim() || "gigachat";
    if (provider !== "gigachat") {
      return NextResponse.json({ error: "UNSUPPORTED_PROVIDER" }, { status: 503, headers: noStore });
    }
    const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
    const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
    if (!keyId || !keyBase64) {
      return NextResponse.json({ error: "DISCOVERY_VAULT_NOT_CONFIGURED" }, { status: 503, headers: noStore });
    }

    const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);

    // Registration uses the dedicated credential-writer role. Its migration
    // grants are restricted to integration identity columns and connection state.
    const pool = getBusinessDirectorCredentialWriterPool();
    const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
    await membership.assertActiveMembership(context);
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
    });

    // Append a redacted audit record; never include the key or its fingerprint.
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
      throw error;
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
            : "CREDENTIAL_VAULT_UNAVAILABLE";
    return NextResponse.json({ error: code }, { status, headers: noStore });
  }
}
