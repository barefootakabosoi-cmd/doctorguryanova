import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer, PostgresCredentialWriterUnitOfWork, PostgresTenantCredentialVault, PostgresTenantUnitOfWork, createPostgresTenantRepositoryFactory } from "../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorCredentialWriterPool, getBusinessDirectorRuntimePool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Stores an owner-supplied provider key encrypted; the plaintext is never persisted or returned. */
export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return NextResponse.json({ error: "INVALID_CONTENT_TYPE" }, { status: 415, headers: { "Cache-Control": "no-store" } });
  }

  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > 40_000) return NextResponse.json({ error: "REQUEST_TOO_LARGE" }, { status: 413, headers: { "Cache-Control": "no-store" } });

  try {
    const body = await request.json() as Record<string, unknown>;
    const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
    if (!apiKey || apiKey.length > 32_768 || /[\r\n]/.test(apiKey)) {
      return NextResponse.json({ error: "INVALID_PROVIDER_KEY" }, { status: 422, headers: { "Cache-Control": "no-store" } });
    }
    const provider = process.env.AI_BD_DISCOVERY_PROVIDER?.trim();
    const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
    const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
    if (!provider || !keyId || !keyBase64) {
      return NextResponse.json({ error: "DISCOVERY_VAULT_NOT_CONFIGURED" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);
    const readUow = new PostgresTenantUnitOfWork(runtimePool, runtimeMembership, createPostgresTenantRepositoryFactory());
    const integrationId = await readUow.run(context, async repositories => {
      const integrations = await repositories.integrations.list(context);
      const matching = integrations.filter(item =>
        item.provider === provider && item.status === "connected" && item.capabilities.some(capability => capability.key === "model.generate")
      );
      if (matching.length !== 1) throw new Error("DISCOVERY_INTEGRATION_NOT_CONFIGURED");
      return matching[0].id;
    });
    const pool = getBusinessDirectorCredentialWriterPool();
    const membership = new PostgresTenantMembershipAuthorizer(pool, owner.subject);
    const unitOfWork = new PostgresCredentialWriterUnitOfWork(pool, membership);
    const vault = new PostgresTenantCredentialVault(unitOfWork, context, { keyId, keyBase64 });
    await vault.storeApiKey({
      tenantId: context.tenantId,
      integrationId: integrationId as import("../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
      provider,
      apiKey,
    });
    return NextResponse.json({ status: "stored", provider }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const status = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? 403
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? 409
        : 503;
    const code = message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED" ? "OWNER_MEMBERSHIP_REQUIRED"
      : message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED" ? "TENANT_SELECTION_REQUIRED"
        : "CREDENTIAL_VAULT_UNAVAILABLE";
    return NextResponse.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
