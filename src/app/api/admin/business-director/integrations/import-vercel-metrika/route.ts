import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectorCatalog, findConnectorCatalogEntry } from "../../../../../../../packages/ai-business-director-discovery/src/provider-catalog";
import {
  PostgresCredentialWriterUnitOfWork,
  PostgresTenantMembershipAuthorizer,
} from "../../../../../../../packages/ai-business-director-postgres/src";
import { AesGcmCredentialVault } from "../../../../../../../packages/ai-business-director-integration-lifecycle/src/credential-vault";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const noStore = { "Cache-Control": "no-store" };

/** Imports the existing production Yandex Metrika OAuth token into this tenant's encrypted vault. */
export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }

  const apiKey = process.env.YANDEX_METRIKA_TOKEN?.trim();
  if (!apiKey) return NextResponse.json({ error: "VERCEL_METRIKA_TOKEN_MISSING" }, { status: 409, headers: noStore });
  if (apiKey.length > 32_768 || /[\r\n]/.test(apiKey)) {
    return NextResponse.json({ error: "VERCEL_METRIKA_TOKEN_INVALID" }, { status: 422, headers: noStore });
  }

  const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
  const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!keyId || !keyBase64 ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64) ||
      Buffer.from(keyBase64, "base64").length !== 32) {
    return NextResponse.json({ error: "CREDENTIAL_VAULT_NOT_CONFIGURED" }, { status: 503, headers: noStore });
  }

  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  let stage = "runtime_context";
  try {
    stage = "runtime_context";
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);
    stage = "credential_writer_pool_init";
    const writerPool = getBusinessDirectorCredentialWriterPool();
    const writerMembership = new PostgresTenantMembershipAuthorizer(writerPool, owner.subject);
    const unitOfWork = new PostgresCredentialWriterUnitOfWork(writerPool, writerMembership);
    const entry = findConnectorCatalogEntry("yandex-metrika", connectorCatalog);
    if (!entry) throw new Error("INTEGRATION_CATALOG_ENTRY_MISSING");

    let alreadyConnected = false;
    await unitOfWork.run(context, async (store, connection) => {
      stage = "integration_registration";
      const integrationId = randomUUID();
      const capabilities = entry.capabilities.map(capability => ({
        key: capability.key,
        mode: capability.mode,
        description: `Read-only capability for ${entry.displayName}.`,
        requiresApproval: capability.mode !== "read",
        supportsIdempotency: false,
        supportsVerification: true,
      }));
      await connection.query(
        `INSERT INTO ai_business_director.integration_instances
          (id,tenant_id,provider,display_name,status,capabilities,created_at)
         VALUES ($1,$2::uuid,$3,$4,'disconnected',$5::jsonb,now())
         ON CONFLICT (tenant_id,provider,display_name) DO NOTHING`,
        [integrationId, context.tenantId, "yandex-metrika", entry.displayName, JSON.stringify(capabilities)],
      );
      const selected = await connection.query<{ id: string; status: string }>(
        `SELECT id, status FROM ai_business_director.integration_instances
         WHERE tenant_id=$1::uuid AND provider=$2 AND display_name=$3 LIMIT 1`,
        [context.tenantId, "yandex-metrika", entry.displayName],
      );
      const selectedIntegration = selected.rows[0];
      if (!selectedIntegration?.id) throw new Error("INTEGRATION_REGISTRATION_FAILED");
      if (selectedIntegration.status === "connected") { alreadyConnected = true; return; }
      await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status='disconnected',connected_at=NULL,last_verified_at=NULL,capabilities=$1::jsonb
         WHERE id=$2::uuid AND tenant_id=$3::uuid`,
        [JSON.stringify(capabilities), selectedIntegration.id, context.tenantId],
      );
      stage = "credential_encrypt";
      await new AesGcmCredentialVault(store, { keyId, keyBase64 }).storeApiKey({
        tenantId: context.tenantId,
        integrationId: selectedIntegration.id as import("../../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
        provider: "yandex-metrika",
        apiKey,
      }, nextStage => { stage = nextStage; });
      stage = "audit_write";
      await connection.query(
        `INSERT INTO ai_business_director.audit_events
          (id,tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at)
         VALUES ($1,$2::uuid,'owner',$3,'integration.provider_key_imported','integration',$4,$5,$6,now())`,
        [randomUUID(), context.tenantId, context.actor.id ?? null, selectedIntegration.id,
          "Existing Vercel Yandex Metrika OAuth token imported into tenant encrypted vault; verification pending.", correlationId],
      );
    }, nextStage => { stage = nextStage; });
    if (alreadyConnected) return NextResponse.json({ status: "already_connected", provider: "yandex-metrika" }, { headers: noStore });
    return NextResponse.json({ status: "stored", provider: "yandex-metrika", connection: "verification_required" }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : message === "credential_vault_tenant_authorization_failed" ? "CREDENTIAL_WRITER_AUTHORIZATION_FAILED"
          : "VERCEL_METRIKA_IMPORT_FAILED";
    const databaseErrorCode = error && typeof error === "object" && "code" in error
      && typeof (error as { code?: unknown }).code === "string"
      && /^[0-9A-Z]{5}$/.test((error as { code: string }).code)
      ? (error as { code: string }).code : undefined;
    const internalErrorCode = /^[A-Z][A-Z0-9_]{2,100}$/.test(message) ? message : undefined;
    console.error("[business-director] Vercel Metrika credential import failed", {
      code, stage, errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
      databaseErrorCode, internalErrorCode, correlationId,
    });
    return NextResponse.json({ error: code, stage, diagnostic: databaseErrorCode, internalDiagnostic: internalErrorCode }, { status, headers: noStore });
  }
}
