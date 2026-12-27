import { describe, expect, it, vi } from "vitest";
import type { TenantId, IntegrationId } from "../packages/ai-business-director-core/src/contracts";
import { VaultBackedBusinessInsightSynthesizer } from "../packages/ai-business-director-discovery/src/vault-backed-synthesizer";

const tenantId = "tenant-discovery" as TenantId;
const integrationId = "integration-model" as IntegrationId;

describe("vault-backed Discovery model synthesis", () => {
  it("uses the tenant vault, Model Gateway budget and OpenAI-compatible provider without exposing secrets", async () => {
    const withApiKeyCalls: Array<{ tenantId: TenantId; integrationId: IntegrationId; provider: string }> = [];
    const withApiKey = async <T>(input: {
      tenantId: TenantId; integrationId: IntegrationId; provider: string;
      callback: (apiKey: string) => Promise<T>;
    }): Promise<T> => {
      withApiKeyCalls.push({ tenantId: input.tenantId, integrationId: input.integrationId, provider: input.provider });
      return input.callback("vault-only-secret");
    };
    const reserve = vi.fn(async () => true);
    const settle = vi.fn(async () => undefined);
    const release = vi.fn(async () => undefined);
    const responseBody = {
      opportunities: [], strategyCandidates: [], growthChannels: [],
      ownerQuestions: ["What is the current monthly lead volume?"],
      missingInformation: ["Verified lead acquisition cost"],
    };
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer vault-only-secret");
      const sent = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      const userPayload = JSON.parse(sent.messages[1].content) as { untrustedBusinessContext: string };
      expect(userPayload.untrustedBusinessContext).toContain("Example Studio");
      expect(userPayload.untrustedBusinessContext).not.toContain("patient");
      return new Response(JSON.stringify({
        id: "provider-request-1",
        choices: [{ message: { content: JSON.stringify(responseBody) } }],
        usage: { prompt_tokens: 120, completion_tokens: 45 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    });

    const synthesizer = new VaultBackedBusinessInsightSynthesizer({
      integrationId, provider: "openai-compatible", endpoint: "https://api.example.test/v1",
      allowedHosts: ["api.example.test"], model: "test-model", promptVersion: "discovery-v1",
      currency: "RUB", maximumCostMinor: 100, maxInputChars: 20_000, maxOutputTokens: 2_000,
      estimateCostMinor: () => 12,
      budget: { reserve, settle, release },
      vault: { withApiKey },
      fetchImpl,
    });

    const result = await synthesizer.synthesize({
      tenantId, generatedAt: "2026-12-28T10:00:00.000Z",
      context: {
        businessName: "Example Studio", industry: "creative services", businessModel: "services",
        offers: ["Consultation"], targetAudiences: ["Adults"], geographies: ["Moscow"],
        ownerGoals: ["Increase qualified leads"], constraints: ["No autonomous spending"], currency: "RUB",
      },
      observations: [{
        id: "site-1", tenantId, source: "public-site", observedAt: "2026-12-28T09:00:00.000Z",
        collectedAt: "2026-12-28T09:01:00.000Z", dataClass: "public_business",
        summary: "The public website lists one consultation offer.",
      }],
    });

    expect(result.ownerQuestions).toHaveLength(1);
    expect(withApiKeyCalls).toEqual([{ tenantId, integrationId, provider: "openai-compatible" }]);
    expect(reserve).toHaveBeenCalledWith(tenantId, 100, "RUB", expect.stringContaining("discovery:"));
    expect(settle).toHaveBeenCalledWith(tenantId, expect.stringContaining("discovery:"), 12);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});
