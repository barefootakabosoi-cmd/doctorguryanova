import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer, PostgresTenantUnitOfWork, createPostgresTenantRepositoryFactory, PostgresCredentialWriterUnitOfWork, PostgresTenantCredentialVault } from "../../../../../../packages/ai-business-director-postgres/src";
import { runBusinessProfileDiscovery, loadValidatedBusinessProfile, businessProfileToDiscoveryContext, VaultBackedBusinessInsightSynthesizer } from "../../../../../../packages/ai-business-director-discovery/src/vault-backed-synthesizer";
import { PublicWebsiteDiscoverySource } from "../../../../../../packages/ai-business-director-discovery/src/public-website-source";
import type { BusinessDiscoverySource } from "../../../../../../packages/ai-business-director-discovery/src/discovery-engine";
import { ModelGatewayError, type ModelBudget } from "../../../../../../packages/ai-business-director-model-gateway/src/gateway";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorRuntimePool, getBusinessDirectorCredentialWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("DISCOVERY_CONFIGURATION_MISSING");
  return value;
}
function safeFailure(error: unknown): { code: string; status: number } {
  const message = error instanceof Error ? error.message : "";
  if (message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED") return { code: "OWNER_MEMBERSHIP_REQUIRED", status: 403 };
  if (message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED") return { code: "TENANT_SELECTION_REQUIRED", status: 409 };
  if (message === "business_profile_not_found") return { code: "BUSINESS_PROFILE_NOT_FOUND", status: 404 };
  if (message === "credential_vault_tenant_authorization_failed") return { code: "CREDENTIAL_ACCESS_DENIED", status: 403 };
  if (message === "DISCOVERY_CONFIGURATION_MISSING" || message === "DISCOVERY_INTEGRATION_NOT_CONFIGURED" || message === "DISCOVERY_MODEL_SETTINGS_NOT_CONFIGURED") return { code: "DISCOVERY_NOT_CONFIGURED", status: 503 };
  if (message === "DISCOVERY_CONFIGURATION_INVALID" || message === "invalid_discovery_provider_configuration" ||
      message === "invalid_model_provider_configuration" || message === "invalid_model_provider_endpoint") {
    return { code: "DISCOVERY_CONFIGURATION_INVALID", status: 503 };
  }
  if (message === "budget_denied") return { code: "DISCOVERY_BUDGET_NOT_APPROVED", status: 403 };
  if (message.includes("not found") || message.includes("not configured")) return { code: "DISCOVERY_DEPENDENCY_NOT_CONFIGURED", status: 503 };
  return { code: "DISCOVERY_RUN_FAILED", status: 502 };
}

/** Owner-only, read-only discovery. No site mutations, patient data or outbound actions. */
export async function POST(request: NextRequest) {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const origin = request.headers.get("origin");
  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "REQUEST_ORIGIN_REJECTED" }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  let stage = "owner_context";
  let vaultStage: "credential_envelope_read" | "credential_decrypt" | "provider_api_check" | undefined;
  let pipelineStage: string | undefined;
  try {
    const runtimePool = getBusinessDirectorRuntimePool();
    const membership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await membership.resolveContext(correlationId);
    const readUow = new PostgresTenantUnitOfWork(runtimePool, membership, createPostgresTenantRepositoryFactory());
    stage = "business_profile_read";
    const profile = await loadValidatedBusinessProfile(context, readUow);
    const discoveryContext = businessProfileToDiscoveryContext(profile);

    const allowedWebsiteHosts = required("AI_BD_DISCOVERY_WEBSITE_HOSTS").split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
    const websiteSource = new PublicWebsiteDiscoverySource({ allowedHosts: allowedWebsiteHosts });
    const configuredWebsiteUrls = discoveryContext.publicWebsiteUrls ?? [];
    const websiteUrls = configuredWebsiteUrls.length > 0
      ? configuredWebsiteUrls
      : allowedWebsiteHosts.map(host => `https://${host}/`);
    const sourceContext = { ...discoveryContext, publicWebsiteUrls: websiteUrls };
    stage = "public_website_collection";
    const collected = await websiteSource.collect({ tenantId: context.tenantId, generatedAt: context.now, context: sourceContext });
    if (collected.length === 0) {
      return NextResponse.json({
        status: "no_evidence",
        message: "Нет доступных публичных страниц в разрешённом списке доменов. Модель не запускалась, бюджет не расходовался.",
        sourceResults: [{ sourceId: websiteSource.id, status: "unavailable", observationCount: 0 }],
      }, { status: 200, headers: { "Cache-Control": "no-store" } });
    }
    const cachedSource: BusinessDiscoverySource = {
      id: websiteSource.id,
      capabilities: websiteSource.capabilities,
      async collect() { return collected; },
    };

    stage = "credential_vault_setup";
    const credentialPool = getBusinessDirectorCredentialWriterPool();
    const credentialMembership = new PostgresTenantMembershipAuthorizer(credentialPool, owner.subject);
    const credentialUow = new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership);
    const vault = new PostgresTenantCredentialVault(credentialUow, context, {
      keyId: required("AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID"),
      keyBase64: required("AI_BD_CREDENTIAL_ENCRYPTION_KEY"),
    });

    const currency = profile.commercial.currency;
    const configured = await readUow.run(context, async repositories => {
      const storedProfile = await repositories.profiles.get(context);
      const rawProfile = storedProfile?.profile && typeof storedProfile.profile === "object"
        ? storedProfile.profile as Record<string, unknown> : {};
      const rawSettings = rawProfile.aiModelSettings && typeof rawProfile.aiModelSettings === "object"
        ? rawProfile.aiModelSettings as Record<string, unknown> : {};
      const providerId = rawSettings.provider;
      const model = typeof rawSettings.model === "string" ? rawSettings.model.trim() : "";
      if ((providerId !== "gigachat" && providerId !== "proxyapi") ||
          !/^[a-zA-Z0-9][-a-zA-Z0-9._:/@+]{0,199}$/.test(model)) {
        throw new Error("DISCOVERY_MODEL_SETTINGS_NOT_CONFIGURED");
      }
      const integrations = await repositories.integrations.list(context);
      const matching = integrations.filter(item =>
        item.provider === providerId && item.status === "connected" &&
        item.capabilities.some(capability => capability.key === "model.generate")
      );
      if (matching.length !== 1) throw new Error("DISCOVERY_INTEGRATION_NOT_CONFIGURED");
      return {
        integrationId: matching[0].id as import("../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
        providerId, model,
        scope: (rawSettings.scope === "GIGACHAT_API_B2B" || rawSettings.scope === "GIGACHAT_API_CORP"
          ? rawSettings.scope : "GIGACHAT_API_PERS") as "GIGACHAT_API_PERS" | "GIGACHAT_API_B2B" | "GIGACHAT_API_CORP",
        maxInputChars: Number.isSafeInteger(rawSettings.maxInputChars) && Number(rawSettings.maxInputChars) > 0
          ? Math.min(Number(rawSettings.maxInputChars), 50_000) : 50_000,
        maxOutputTokens: Number.isSafeInteger(rawSettings.maxOutputTokens) && Number(rawSettings.maxOutputTokens) > 0
          ? Math.min(Number(rawSettings.maxOutputTokens), 4_000) : 1_800,
      };
    });
    // Monetary caps are deliberately optional. The gateway skips reservations
    // unless the owner explicitly configures one; provider usage remains reported.
    const noFinancialBudget: ModelBudget = {
      async reserve() { return false; },
      async settle() {},
      async release() {},
    };
    const providerEndpoint = configured.providerId === "gigachat"
      ? "https://api.giga.chat"
      : "https://api.proxyapi.ru/openai/v1";
    const providerHosts = configured.providerId === "gigachat"
      ? ["api.giga.chat"] : ["api.proxyapi.ru"];
    const synthesizer = new VaultBackedBusinessInsightSynthesizer({
      integrationId: configured.integrationId,
      provider: configured.providerId,
      endpoint: providerEndpoint,
      allowedHosts: providerHosts,
      model: configured.model,
      authScope: configured.scope,
      promptVersion: "business-discovery-v1",
      currency,
      maxInputChars: configured.maxInputChars,
      maxOutputTokens: configured.maxOutputTokens,
      estimateCostMinor: () => 0,
      budget: noFinancialBudget,
      vault,
      onVaultStage: (currentStage) => { vaultStage = currentStage; },
      onPipelineStage: (currentStage) => { pipelineStage = currentStage; },
    });

    stage = "model_generation";
    const report = await runBusinessProfileDiscovery({
      profile,
      sources: [cachedSource],
      synthesizer,
      generatedAt: context.now,
      opportunityWeights: { impact: 0.35, urgency: 0.2, confidence: 0.3, effort: 0.15 },
      strategyObjective: {
        key: "profitable_growth",
        description: "Increase sustainable operating profit and return on investment",
        weights: { impact: 0.3, speed: 0.1, cost: 0.2, confidence: 0.2, risk: 0.1, effort: 0.1 },
        constraints: {
          currency,
          maxDurationDays: 180,
          minimumConfidence: 0.3,
          allowedCapabilities: ["business.public_website.read", "partner.research.read", "seo.audit.read"],
        },
      },
    });

    return NextResponse.json({ status: "completed", report }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    const failure = safeFailure(error);
    const modelFailure = error instanceof ModelGatewayError ? error : null;
    const errorMessage = error instanceof Error ? error.message : "";
    const knownDiscoveryErrors: Record<string, string> = {
      "Discovery requires a business name, industry and ISO currency code.": "DISCOVERY_CONTEXT_REQUIRED_FIELDS",
      "Discovery economics are invalid or do not match the business currency.": "DISCOVERY_ECONOMICS_INVALID",
      "Discovery context contains an empty list item.": "DISCOVERY_CONTEXT_EMPTY_ITEM",
      "Discovery sources must declare read-only capabilities.": "DISCOVERY_SOURCE_CAPABILITY_INVALID",
      "Duplicate discovery source ID.": "DISCOVERY_DUPLICATE_SOURCE_ID",
      "Cross-tenant discovery observation rejected.": "DISCOVERY_CROSS_TENANT_OBSERVATION",
      "Personal or patient data is forbidden in business discovery.": "DISCOVERY_FORBIDDEN_DATA_CLASS",
      "Discovery observation identity, source and summary are required.": "DISCOVERY_OBSERVATION_REQUIRED_FIELDS",
      "Discovery observation timestamps must be valid ISO timestamps.": "DISCOVERY_OBSERVATION_TIMESTAMP_INVALID",
      "Duplicate discovery observation ID.": "DISCOVERY_DUPLICATE_OBSERVATION_ID",
      "Synthesized insight contains evidence that was not present in the collected observations.": "DISCOVERY_EVIDENCE_NOT_BACKED",
      "Cross-tenant opportunity synthesis rejected.": "DISCOVERY_CROSS_TENANT_OPPORTUNITY",
      "Cross-tenant strategy synthesis rejected.": "DISCOVERY_CROSS_TENANT_STRATEGY",
      "Cross-tenant growth-channel synthesis rejected.": "DISCOVERY_CROSS_TENANT_CHANNEL",
      "Growth-channel identity, rationale, audience and experiment are required.": "DISCOVERY_CHANNEL_REQUIRED_FIELDS",
      "Growth-channel duration and confidence are invalid.": "DISCOVERY_CHANNEL_METRICS_INVALID",
      "Growth-channel estimated cost must be a non-negative integer in minor currency units.": "DISCOVERY_CHANNEL_COST_INVALID",
      "Growth-channel currency must be an ISO 4217 code.": "DISCOVERY_CHANNEL_CURRENCY_INVALID",
      "Growth-channel assessments must include evidence, assumptions and risks.": "DISCOVERY_CHANNEL_EVIDENCE_INCOMPLETE",
    };
    const safeErrorCode = knownDiscoveryErrors[errorMessage] ??
      (modelFailure ? "MODEL_GATEWAY_FAILURE" : "UNCLASSIFIED_DISCOVERY_ERROR");
    const stackFrames = error instanceof Error && error.stack
      ? error.stack.split(/\r?\n/).slice(1, 6).map((line) => line.trim().slice(0, 240))
      : [];
    console.error("[business-director] discovery run failed", {
      code: failure.code, stage,
      ...(vaultStage ? { vaultStage } : {}),
      ...(pipelineStage ? { pipelineStage } : {}),
      errorName: error instanceof Error ? error.name.slice(0, 80) : "NonErrorThrown",
      safeErrorCode,
      ...(stackFrames.length ? { stackFrames } : {}),
      ...(modelFailure ? {
        modelGatewayCode: modelFailure.code,
        ...(modelFailure.providerFailure ? {
          providerStage: modelFailure.providerFailure.stage,
          providerSafeCode: modelFailure.providerFailure.safeCode,
          ...(modelFailure.providerFailure.httpStatus ? { providerHttpStatus: modelFailure.providerFailure.httpStatus } : {}),
        } : {}),
      } : {}),
      correlationId,
    });
    return NextResponse.json({ error: failure.code, stage }, {
      status: failure.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
