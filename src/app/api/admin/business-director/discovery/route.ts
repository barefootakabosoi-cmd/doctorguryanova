import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer, PostgresTenantUnitOfWork, createPostgresTenantRepositoryFactory, PostgresCredentialWriterUnitOfWork, PostgresTenantCredentialVault, PostgresModelGatewayBudget } from "../../../../../../packages/ai-business-director-postgres/src";
import { runBusinessProfileDiscovery, loadValidatedBusinessProfile, businessProfileToDiscoveryContext, VaultBackedBusinessInsightSynthesizer } from "../../../../../../packages/ai-business-director-discovery/src/vault-backed-synthesizer";
import { PublicWebsiteDiscoverySource } from "../../../../../../packages/ai-business-director-discovery/src/public-website-source";
import type { BusinessDiscoverySource } from "../../../../../../packages/ai-business-director-discovery/src/discovery-engine";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorRuntimePool, getBusinessDirectorCredentialWriterPool } from "@/lib/business-director/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("DISCOVERY_CONFIGURATION_MISSING");
  return value;
}
function positiveInteger(name: string, maximum: number): number {
  const value = Number(required(name));
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) throw new Error("DISCOVERY_CONFIGURATION_INVALID");
  return value;
}
function safeFailure(error: unknown): { code: string; status: number } {
  const message = error instanceof Error ? error.message : "";
  if (message === "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED") return { code: "OWNER_MEMBERSHIP_REQUIRED", status: 403 };
  if (message === "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED") return { code: "TENANT_SELECTION_REQUIRED", status: 409 };
  if (message === "business_profile_not_found") return { code: "BUSINESS_PROFILE_NOT_FOUND", status: 404 };
  if (message === "credential_vault_tenant_authorization_failed") return { code: "CREDENTIAL_ACCESS_DENIED", status: 403 };
  if (message === "DISCOVERY_CONFIGURATION_MISSING" || message === "DISCOVERY_INTEGRATION_NOT_CONFIGURED" || message === "DISCOVERY_BUDGET_POLICY_NOT_CONFIGURED") return { code: "DISCOVERY_NOT_CONFIGURED", status: 503 };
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

  try {
    const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
    const runtimePool = getBusinessDirectorRuntimePool();
    const membership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
    const context = await membership.resolveContext(correlationId);
    const readUow = new PostgresTenantUnitOfWork(runtimePool, membership, createPostgresTenantRepositoryFactory());
    const profile = await loadValidatedBusinessProfile(context, readUow);
    const discoveryContext = businessProfileToDiscoveryContext(profile);

    const allowedWebsiteHosts = required("AI_BD_DISCOVERY_WEBSITE_HOSTS").split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
    const websiteSource = new PublicWebsiteDiscoverySource({ allowedHosts: allowedWebsiteHosts });
    const collected = await websiteSource.collect({ tenantId: context.tenantId, generatedAt: context.now, context: discoveryContext });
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

    const credentialPool = getBusinessDirectorCredentialWriterPool();
    const credentialMembership = new PostgresTenantMembershipAuthorizer(credentialPool, owner.subject);
    const credentialUow = new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership);
    const vault = new PostgresTenantCredentialVault(credentialUow, context, {
      keyId: required("AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID"),
      keyBase64: required("AI_BD_CREDENTIAL_ENCRYPTION_KEY"),
    });

    const currency = profile.commercial.currency;
    const providerId = required("AI_BD_DISCOVERY_PROVIDER");
    const configured = await readUow.run(context, async repositories => {
      const integrations = await repositories.integrations.list(context);
      const matching = integrations.filter(item =>
        item.provider === providerId &&
        item.status === "connected" &&
        item.capabilities.some(capability => capability.key === "model.generate")
      );
      if (matching.length !== 1) throw new Error("DISCOVERY_INTEGRATION_NOT_CONFIGURED");
      const integration = matching[0];
      const policies = await repositories.policies.listActive(context, integration.id, "model.generate");
      const approved = policies.filter(policy =>
        policy.tenantId === context.tenantId &&
        policy.integrationId === integration.id &&
        policy.capability === "model.generate" &&
        policy.approvalMode === "never" &&
        (policy.resourcePattern === "model-gateway" || policy.resourcePattern === "*"
          || (policy.resourcePattern.endsWith("*") && "model-gateway".startsWith(policy.resourcePattern.slice(0, -1)))) &&
        Boolean(policy.budgetId) &&
        policy.maxAmount?.currency === currency &&
        policy.budgetLimit?.currency === currency
      );
      if (approved.length !== 1) throw new Error("DISCOVERY_BUDGET_POLICY_NOT_CONFIGURED");
      return { integrationId: integration.id as import("../../../../../../packages/ai-business-director-core/src/contracts").IntegrationId,
        budgetId: approved[0].budgetId!, policyId: approved[0].id };
    });
    const inputRate = positiveInteger("AI_BD_DISCOVERY_INPUT_COST_PER_1K_MINOR", 1_000_000);
    const outputRate = positiveInteger("AI_BD_DISCOVERY_OUTPUT_COST_PER_1K_MINOR", 1_000_000);
    const budget = new PostgresModelGatewayBudget(context, readUow, {
      integrationId: configured.integrationId,
      budgetId: configured.budgetId,
      policyId: configured.policyId,
      capability: "model.generate",
      currency,
    });
    const synthesizer = new VaultBackedBusinessInsightSynthesizer({
      integrationId: configured.integrationId,
      provider: providerId,
      endpoint: required("AI_BD_DISCOVERY_ENDPOINT"),
      allowedHosts: required("AI_BD_DISCOVERY_PROVIDER_HOSTS").split(",").map(host => host.trim().toLowerCase()).filter(Boolean),
      model: required("AI_BD_DISCOVERY_MODEL"),
      authScope: process.env.GIGACHAT_SCOPE === "GIGACHAT_API_B2B" || process.env.GIGACHAT_SCOPE === "GIGACHAT_API_CORP" ? process.env.GIGACHAT_SCOPE : "GIGACHAT_API_PERS",
      promptVersion: "business-discovery-v1",
      currency,
      maximumCostMinor: positiveInteger("AI_BD_DISCOVERY_MAX_COST_MINOR", 100_000),
      maxInputChars: positiveInteger("AI_BD_DISCOVERY_MAX_INPUT_CHARS", 50_000),
      maxOutputTokens: positiveInteger("AI_BD_DISCOVERY_MAX_OUTPUT_TOKENS", 4_000),
      estimateCostMinor: ({ inputTokens, outputTokens }) => Math.ceil((inputTokens * inputRate + outputTokens * outputRate) / 1000),
      budget,
      vault,
    });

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
    return NextResponse.json({ error: failure.code }, {
      status: failure.status,
      headers: { "Cache-Control": "no-store" },
    });
  }
}
