import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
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

/**
 * One-click migration of the existing Vercel GigaChat credentials into the
 * tenant-scoped encrypted vault. Plaintext secrets never leave this server route.
 * This stores credentials only; the separate read-only verify action confirms API access.
 */
export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }

  const clientId = process.env.GIGACHAT_CLIENT_ID?.trim();
  const encodedSecret = process.env.GIGACHAT_CLIENT_SECRET?.trim();
  if (!clientId || !encodedSecret) {
    return NextResponse.json({ error: "VERCEL_GIGACHAT_CREDENTIALS_MISSING" }, { status: 409, headers: noStore });
  }
  if (clientId.length > 4096 || encodedSecret.length > 8192 || /[\r\n]/.test(clientId + encodedSecret)) {
    return NextResponse.json({ error: "VERCEL_GIGACHAT_CREDENTIALS_INVALID" }, { status: 422, headers: noStore });
  }

  const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
  const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!keyId || !keyBase64 ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64)) {
    return NextResponse.json({ error: "CREDENTIAL_VAULT_NOT_CONFIGURED" }, { status: 503, headers: noStore });
  }
  let keyBytes = 0;
  try { keyBytes = Buffer.from(keyBase64, "base64").length; } catch { keyBytes = 0; }
  if (keyBytes !== 32) {
    return NextResponse.json({ error: "CREDENTIAL_ENCRYPTION_KEY_INVALID" }, { status: 503, headers: noStore });
  }

  let decodedSecret = "";
  try {
    decodedSecret = Buffer.from(encodedSecret, "base64").toString("utf8");
  } catch {
    decodedSecret = "";
  }
  if (!decodedSecret || decodedSecret.includes("\u0000")) {
    return NextResponse.json({ error: "VERCEL_GIGACHAT_CREDENTIALS_INVALID" }, { status: 422, headers: noStore });
  }

  const apiKey = Buffer.from(`${clientId}:${decodedSecret}`, "utf8").toString("base64");
  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();

  try {
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);

    const writerPool = getBusinessDirectorCredentialWriterPool();
    const writerMembership = new PostgresTenantMembershipAuthorizer(writerPool, owner.subject);
    const unitOfWork = new PostgresCredentialWriterUnitOfWork(writerPool, writerMembership);

    let alreadyConnected = false;
    await unitOfWork.run(context, async (store, connection) => {
      const provider = "gigachat";
      const displayName = "GigaChat";
      const initialCapabilities = [{
        key: "model.generate",
        mode: "read",
        description: "Generate structured business analysis using the owner's approved model budget.",
        requiresApproval: true,
        supportsIdempotency: false,
        supportsVerification: false,
      }];

      await connection.query(
        `INSERT INTO ai_business_director.integration_instances
          (id, tenant_id, provider, display_name, status, capabilities, created_at)
         VALUES ($1, $2::uuid, $3, $4, 'disconnected', $5::jsonb, now())
         ON CONFLICT (tenant_id, provider, display_name) DO NOTHING`,
        [randomUUID(), context.tenantId, provider, displayName, JSON.stringify(initialCapabilities)],
      );

      const selected = await connection.query<{ id: string; capabilities: unknown; status: string }>(
        `SELECT id, capabilities, status FROM ai_business_director.integration_instances
         WHERE tenant_id = $1::uuid AND provider = $2 AND display_name = $3 LIMIT 1`,
        [context.tenantId, provider, displayName],
      );
      const integration = selected.rows[0];
      if (!integration?.id) throw new Error("INTEGRATION_REGISTRATION_FAILED");
      let capabilities: unknown = integration.capabilities;
      if (typeof capabilities === "string") capabilities = JSON.parse(capabilities) as unknown;
      const existing = Array.isArray(capabilities) ? capabilities : [];
      const merged = [
        ...existing.filter(item => !(item && typeof item === "object" &&
          (item as Record<string, unknown>).key === "model.generate")),
        ...initialCapabilities,
      ];

      if (integration.status === "connected") {
        // Preserve a working credential, repairing only the missing capability if necessary.
        if (!existing.some(item => item && typeof item === "object" &&
          (item as Record<string, unknown>).key === "model.generate")) {
          await connection.query(
            `UPDATE ai_business_director.integration_instances
             SET capabilities=$1::jsonb WHERE id=$2::uuid AND tenant_id=$3::uuid`,
            [JSON.stringify(merged), integration.id, context.tenantId],
          );
        }
        alreadyConnected = true;
        return;
      }

      await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status='disconnected', connected_at=NULL, last_verified_at=NULL, capabilities=$1::jsonb
         WHERE id=$2::uuid AND tenant_id=$3::uuid`,
        [JSON.stringify(merged), integration.id, context.tenantId],
      );

      await new AesGcmCredentialVault(store, { keyId, keyBase64 }).storeApiKey({
        tenantId: context.tenantId,
        integrationId: integration.id as import("../../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
        provider,
        apiKey,
      });

      await connection.query(
        `INSERT INTO ai_business_director.audit_events
          (id,tenant_id,actor_type,actor_id,event_type,entity_type,entity_id,safe_summary,correlation_id,occurred_at)
         VALUES ($1,$2::uuid,'owner',$3,'integration.provider_key_imported','integration',$4,$5,$6,now())`,
        [randomUUID(), context.tenantId, context.actor.id ?? null, integration.id,
          "Existing Vercel GigaChat credentials imported into the tenant encrypted vault; verification pending.", correlationId],
      );
    });

    if (alreadyConnected) return NextResponse.json({ status: "already_connected", provider: "gigachat", providerName: "GigaChat" }, { headers: noStore });
    return NextResponse.json({
      status: "stored",
      provider: "gigachat",
      providerName: "GigaChat",
      connection: "verification_required",
    }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409 : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : message === "credential_vault_tenant_authorization_failed" ? "CREDENTIAL_WRITER_AUTHORIZATION_FAILED"
          : "VERCEL_GIGACHAT_IMPORT_FAILED";
    console.error("[business-director] Vercel GigaChat credential import failed", {
      code,
      errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
      correlationId,
    });
    return NextResponse.json({ error: code }, { status, headers: noStore });
  }
}
