import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { connectorCatalog, findConnectorCatalogEntry } from "../../../../../../../packages/ai-business-director-discovery/src/provider-catalog";
import { AesGcmCredentialVault } from "../../../../../../../packages/ai-business-director-integration-lifecycle/src/credential-vault";
import {
  PostgresCredentialWriterUnitOfWork,
  PostgresTenantMembershipAuthorizer,
} from "../../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };
const safeProviderIds = new Set([
  "google-search-console",
  "yandex-webmaster",
  "yandex-metrika",
  "yandex-direct",
  "proxyapi",
]);

function encryptionConfiguration() {
  const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
  const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!keyId || !keyBase64 ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64)) {
    throw new Error("CREDENTIAL_VAULT_NOT_CONFIGURED");
  }
  let bytes = 0;
  try { bytes = atob(keyBase64).length; } catch { bytes = 0; }
  if (bytes !== 32) throw new Error("CREDENTIAL_ENCRYPTION_KEY_INVALID");
  return { keyId, keyBase64 };
}

function capabilityPayload(provider: string) {
  if (provider === "proxyapi") return [{ key: "model.generate", mode: "read", description: "Generate structured business analysis using the owner-approved model budget.", requiresApproval: true, supportsIdempotency: false, supportsVerification: true }];
  const entry = findConnectorCatalogEntry(provider, connectorCatalog);
  if (!entry) throw new Error("UNSUPPORTED_INTEGRATION_PROVIDER");
  return entry.capabilities.map(capability => ({
    key: capability.key,
    mode: capability.mode,
    description: `Read-only capability for ${displayName}.`,
    requiresApproval: capability.mode !== "read",
    supportsIdempotency: false,
    supportsVerification: true,
  }));
}

export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "INVALID_CONTENT_TYPE" }, { status: 415, headers: noStore });
  }
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 40_000) return NextResponse.json({ error: "REQUEST_TOO_LARGE" }, { status: 413, headers: noStore });

  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  let stage = "request_validation";
  try {
    const body = await request.json() as Record<string, unknown>;
    const provider = typeof body.provider === "string" ? body.provider : "";
    if (!safeProviderIds.has(provider)) {
      return NextResponse.json({ error: "UNSUPPORTED_INTEGRATION_PROVIDER" }, { status: 422, headers: noStore });
    }
    const entry = provider === "proxyapi" ? null : findConnectorCatalogEntry(provider, connectorCatalog);
    if (!entry && provider !== "proxyapi") return NextResponse.json({ error: "UNSUPPORTED_INTEGRATION_PROVIDER" }, { status: 422, headers: noStore });
    const displayName = provider === "proxyapi" ? "ProxyAPI" : entry!.displayName;

    const keyConfiguration = encryptionConfiguration();
    const credentials = body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials)
      ? body.credentials as Record<string, unknown>
      : {};
    let apiKey = "";
    if (provider === "google-search-console") {
      for (const field of ["clientId", "clientSecret", "refreshToken"] as const) {
        if (typeof credentials[field] !== "string" || !String(credentials[field]).trim() || String(credentials[field]).length > 8192) {
          return NextResponse.json({ error: "INVALID_OAUTH_CREDENTIALS", field }, { status: 422, headers: noStore });
        }
      }
    } else {
      apiKey = typeof credentials.accessToken === "string" ? credentials.accessToken.trim() : "";
      if (!apiKey || apiKey.length > 32_768 || /[\r\n]/.test(apiKey)) {
        return NextResponse.json({ error: "INVALID_ACCESS_TOKEN" }, { status: 422, headers: noStore });
      }
    }

    stage = "runtime_owner_context";
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);

    stage = "credential_writer_transaction";
    const writerPool = getBusinessDirectorCredentialWriterPool();
    const writerMembership = new PostgresTenantMembershipAuthorizer(writerPool, owner.subject);
    const unitOfWork = new PostgresCredentialWriterUnitOfWork(writerPool, writerMembership);
    const integrationId = randomUUID();
    const capabilities = capabilityPayload(provider);

    await unitOfWork.run(context, async (store, connection) => {
      stage = "integration_registration";
      await connection.query(
        `INSERT INTO ai_business_director.integration_instances
          (id, tenant_id, provider, display_name, status, capabilities, created_at)
         VALUES ($1, $2::uuid, $3, $4, 'disconnected', $5::jsonb, now())
         ON CONFLICT (tenant_id, provider, display_name) DO NOTHING`,
        [integrationId, context.tenantId, provider, entry.displayName, JSON.stringify(capabilities)],
      );
      const selected = await connection.query<{ id: string }>(
        `SELECT id FROM ai_business_director.integration_instances
         WHERE tenant_id=$1::uuid AND provider=$2 AND display_name=$3 LIMIT 1`,
        [context.tenantId, provider, entry.displayName],
      );
      const selectedIntegration = selected.rows[0];
      if (!selectedIntegration?.id) throw new Error("INTEGRATION_REGISTRATION_FAILED");

      // Replacing a credential invalidates the previous verification state.
      await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status='disconnected', connected_at=NULL, last_verified_at=NULL
         WHERE tenant_id=$1::uuid AND id=$2::uuid`,
        [context.tenantId, selectedIntegration.id],
      );

      stage = "credential_encryption";
      const vault = new AesGcmCredentialVault(store, keyConfiguration);
      if (provider === "google-search-console") {
        await vault.storeOAuthClientCredentials({
          tenantId: context.tenantId,
          integrationId: selectedIntegration.id as import("../../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
          provider,
          credentials: {
            clientId: String(credentials.clientId).trim(),
            clientSecret: String(credentials.clientSecret).trim(),
            refreshToken: String(credentials.refreshToken).trim(),
            scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
          },
        });
      } else {
        await vault.storeApiKey({
          tenantId: context.tenantId,
          integrationId: selectedIntegration.id as import("../../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
          provider,
          apiKey,
        });
      }

      stage = "audit_write";
      await connection.query(
        `INSERT INTO ai_business_director.audit_events
          (id,tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at)
         VALUES ($1,$2::uuid,'owner',$3,'integration.credentials_saved','integration',$4,$5,$6,now())`,
        [
          randomUUID(), context.tenantId, context.actor.id ?? null, selectedIntegration.id,
          `${entry.displayName} credentials encrypted and saved; verification pending.`, correlationId,
        ],
      );
    });

    return NextResponse.json({
      status: "stored",
      provider,
      providerName: entry.displayName,
      connection: "verification_required",
    }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : message === "CREDENTIAL_VAULT_NOT_CONFIGURED" || message === "CREDENTIAL_ENCRYPTION_KEY_INVALID" ? message
          : stage === "integration_registration" ? "INTEGRATION_REGISTRATION_FAILED"
            : stage === "credential_encryption" ? "CREDENTIAL_ENCRYPTION_FAILED"
              : stage === "audit_write" ? "CREDENTIAL_AUDIT_WRITE_FAILED" : "CREDENTIAL_SAVE_FAILED";
    console.error("[business-director] integration credentials save failed", {
      code, stage, errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown", correlationId,
    });
    return NextResponse.json({ error: code, stage }, { status, headers: noStore });
  }
}
