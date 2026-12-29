import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  PostgresTenantMembershipAuthorizer,
  PostgresTenantUnitOfWork,
  createPostgresTenantRepositoryFactory,
} from "../../../../../../../packages/ai-business-director-postgres/src";
import { GigaChatModelProvider } from "../../../../../../../packages/ai-business-director-model-gateway/src/gigachat-provider";
import { OpenAICompatibleModelProvider } from "../../../../../../../packages/ai-business-director-model-gateway/src/openai-compatible-provider";
import { PostgresCredentialWriterUnitOfWork, PostgresTenantCredentialVault } from "../../../../../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

/** Read-only provider check: OAuth token + GET /v1/models. Never calls chat/completions. */
export async function POST(request: NextRequest) {
  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  let diagnosticStage = "owner_context";
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: noStore });
  }

  try {
    diagnosticStage = "runtime_database";
    const runtimePool = getBusinessDirectorRuntimePool();
    const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await runtimeMembership.resolveContext(correlationId);
    diagnosticStage = "integration_lookup";
    const readUow = new PostgresTenantUnitOfWork(runtimePool, runtimeMembership, createPostgresTenantRepositoryFactory());
    const providerId = process.env.AI_BD_DISCOVERY_PROVIDER?.trim() || "gigachat";
    const providerDisplayName = providerId === "gigachat" ? "GigaChat"
      : providerId === "proxyapi" ? "ProxyAPI"
        : null;
    if (!providerDisplayName) throw new Error("DISCOVERY_PROVIDER_UNSUPPORTED");
    const integration = await readUow.run(context, async repositories => {
      const matches = (await repositories.integrations.list(context)).filter(item =>
        item.provider === providerId &&
        item.displayName === providerDisplayName &&
        item.capabilities.some(capability => capability.key === "model.generate")
      );
      if (matches.length !== 1) throw new Error("DISCOVERY_INTEGRATION_NOT_CONFIGURED");
      return matches[0];
    });

    diagnosticStage = "credential_vault_config";
    const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
    const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
    if (!keyId || !keyBase64) throw new Error("DISCOVERY_VAULT_NOT_CONFIGURED");

    diagnosticStage = "credential_vault_read";
    const credentialPool = getBusinessDirectorCredentialWriterPool();
    const credentialMembership = new PostgresTenantMembershipAuthorizer(credentialPool, owner.subject);
    const vault = new PostgresTenantCredentialVault(
      new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership),
      context,
      { keyId, keyBase64 },
    );

    // withApiKey decrypts the stored credential before invoking the callback.
    // Keep this stage separate from the provider network requests below.
    diagnosticStage = "credential_vault_decrypt";
    const scope = process.env.GIGACHAT_SCOPE === "GIGACHAT_API_B2B" || process.env.GIGACHAT_SCOPE === "GIGACHAT_API_CORP"
      ? process.env.GIGACHAT_SCOPE
      : "GIGACHAT_API_PERS";
    const modelIds = await vault.withApiKey({
      tenantId: context.tenantId,
      integrationId: integration.id,
      provider: integration.provider,
      callback: async apiKey => {
        if (providerId === "gigachat") {
          const provider = new GigaChatModelProvider({
            id: "gigachat",
            endpoint: "https://api.giga.chat/v1",
            allowedHosts: ["api.giga.chat"],
            clientCredentials: apiKey,
            scope,
            models: [process.env.AI_BD_DISCOVERY_MODEL?.trim() || "GigaChat:latest"],
            currency: "RUB",
            estimateCostMinor: () => 0,
          });
          const result = await provider.verifyConnection(
            AbortSignal.timeout(15_000),
            stage => { diagnosticStage = stage; },
          );
          return result.modelIds;
        }
        const endpoint = process.env.AI_BD_DISCOVERY_ENDPOINT?.trim();
        const model = process.env.AI_BD_DISCOVERY_MODEL?.trim();
        const allowedHosts = (process.env.AI_BD_DISCOVERY_PROVIDER_HOSTS || "api.proxyapi.ru")
          .split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
        if (!endpoint || !model) throw new Error("DISCOVERY_CONFIGURATION_MISSING");
        const provider = new OpenAICompatibleModelProvider({
          id: "proxyapi",
          endpoint,
          allowedHosts,
          apiKey,
          models: [model],
          currency: "RUB",
          estimateCostMinor: () => 0,
        });
        const result = await provider.verifyConnection(AbortSignal.timeout(15_000));
        if (!result.modelIds.includes(model)) throw new Error("openai_compatible_model_not_available");
        return result.modelIds;
      },
    });

    diagnosticStage = "mark_connected";
    // Mark connected only after OAuth and the read-only model catalog request both succeed.
    await credentialMembership.assertActiveMembership(context);
    const connection = await credentialPool.connect();
    let transactionOpen = false;
    let discard = false;
    try {
      await connection.query("BEGIN");
      transactionOpen = true;
      await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await credentialMembership.assertActiveMembershipInTransaction(context, connection);
      const updated = await connection.query(
        `UPDATE ai_business_director.integration_instances
         SET status = 'connected', connected_at = COALESCE(connected_at, now()), last_verified_at = now()
         WHERE id = $1::uuid AND tenant_id = $2::uuid AND provider = $3 AND display_name = $4`,
        [integration.id, context.tenantId, integration.provider, integration.displayName],
      );
      if (updated.rowCount !== 1) throw new Error("DISCOVERY_INTEGRATION_UPDATE_FAILED");
      await connection.query(
        `INSERT INTO ai_business_director.audit_events
          (id, tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id, occurred_at)
         VALUES ($1, $2::uuid, 'owner', $3, 'integration.provider_verified', 'integration', $4, $5, $6, now())`,
        [randomUUID(), context.tenantId, context.actor.id ?? null, integration.id,
          `${integration.displayName} authentication and model catalog check succeeded; no model generation was performed.`, correlationId],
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

    return NextResponse.json({
      status: "connected",
      provider: integration.provider,
      providerName: integration.displayName,
      modelCatalogCount: modelIds.length,
      checkedAt: new Date().toISOString(),
      generationPerformed: false,
    }, { headers: noStore });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    // Expose only allow-listed diagnostic categories. Never return provider bodies,
    // credentials, tokens, SQL messages, or arbitrary exception text to the browser.
    const diagnostics: Record<string, { status: number; code: string }> = {
      BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED: { status: 403, code: "OWNER_MEMBERSHIP_REQUIRED" },
      BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED: { status: 409, code: "TENANT_SELECTION_REQUIRED" },
      DISCOVERY_VAULT_NOT_CONFIGURED: { status: 503, code: "DISCOVERY_VAULT_NOT_CONFIGURED" },
      DISCOVERY_INTEGRATION_NOT_CONFIGURED: { status: 409, code: "DISCOVERY_INTEGRATION_NOT_CONFIGURED" },
      gigachat_credentials_invalid: { status: 422, code: "GIGACHAT_KEY_FORMAT_INVALID" },
      gigachat_oauth_failed: { status: 502, code: "GIGACHAT_AUTH_FAILED" },
      gigachat_oauth_invalid_response: { status: 502, code: "GIGACHAT_OAUTH_INVALID_RESPONSE" },
      gigachat_oauth_timeout: { status: 504, code: "GIGACHAT_OAUTH_TIMEOUT" },
      gigachat_oauth_network_error: { status: 502, code: "GIGACHAT_OAUTH_NETWORK_ERROR" },
      gigachat_oauth_transport_error: { status: 502, code: "GIGACHAT_OAUTH_TRANSPORT_ERROR" },
      gigachat_models_check_failed: { status: 502, code: "GIGACHAT_MODELS_UNAVAILABLE" },
      gigachat_models_invalid_response: { status: 502, code: "GIGACHAT_MODELS_INVALID_RESPONSE" },
      gigachat_models_timeout: { status: 504, code: "GIGACHAT_MODELS_TIMEOUT" },
      gigachat_models_network_error: { status: 502, code: "GIGACHAT_MODELS_NETWORK_ERROR" },
      gigachat_models_transport_error: { status: 502, code: "GIGACHAT_MODELS_TRANSPORT_ERROR" },
      gigachat_models_empty: { status: 502, code: "GIGACHAT_MODELS_EMPTY" },
      openai_compatible_auth_failed: { status: 401, code: "PROXYAPI_AUTH_FAILED" },
      openai_compatible_models_check_failed: { status: 502, code: "PROXYAPI_MODELS_UNAVAILABLE" },
      openai_compatible_models_invalid_response: { status: 502, code: "PROXYAPI_MODELS_INVALID_RESPONSE" },
      openai_compatible_models_empty: { status: 502, code: "PROXYAPI_MODELS_EMPTY" },
      openai_compatible_models_timeout: { status: 504, code: "PROXYAPI_MODELS_TIMEOUT" },
      openai_compatible_models_network_error: { status: 502, code: "PROXYAPI_NETWORK_ERROR" },
      openai_compatible_model_not_available: { status: 422, code: "PROXYAPI_MODEL_NOT_AVAILABLE" },
      DISCOVERY_PROVIDER_UNSUPPORTED: { status: 503, code: "UNSUPPORTED_PROVIDER" },
      DISCOVERY_CONFIGURATION_MISSING: { status: 503, code: "DISCOVERY_CONFIGURATION_MISSING" },
    };
    const diagnostic = diagnostics[message] ?? { status: 503, code: "PROVIDER_VERIFICATION_FAILED" };
    console.error("[business-director] provider verification failed", {
      code: diagnostic.code,
      stage: diagnosticStage,
      errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
      correlationId,
    });
    return NextResponse.json({ error: diagnostic.code }, { status: diagnostic.status, headers: noStore });
  }
}
