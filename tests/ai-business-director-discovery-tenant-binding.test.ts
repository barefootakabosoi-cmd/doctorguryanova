import { describe, expect, it } from "vitest";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
import { bindDiscoverySynthesisTenant } from "../packages/ai-business-director-discovery/src/vault-backed-synthesizer";
import type { BusinessDiscoverySynthesis } from "../packages/ai-business-director-discovery/src/discovery-engine";

describe("Discovery synthesis tenant binding", () => {
  it("overwrites model-supplied tenant IDs with the authenticated tenant", () => {
    const synthesis = {
      opportunities: [{ id: "op-1", tenantId: "model-invented-tenant" }],
      strategyCandidates: [{ id: "strategy-1", tenantId: "model-invented-tenant" }],
      growthChannels: [{ id: "channel-1", tenantId: "model-invented-tenant" }],
      ownerQuestions: [],
      missingInformation: [],
    } as unknown as BusinessDiscoverySynthesis;

    const result = bindDiscoverySynthesisTenant(synthesis, "authenticated-tenant" as TenantId);

    expect(result.opportunities[0].tenantId).toBe("authenticated-tenant");
    expect(result.strategyCandidates[0].tenantId).toBe("authenticated-tenant");
    expect(result.growthChannels[0].tenantId).toBe("authenticated-tenant");
    expect(result.opportunities[0].id).toBe("op-1");
  });

  it("rejects non-object records instead of passing malformed model output downstream", () => {
    const synthesis = {
      opportunities: [null],
      strategyCandidates: [],
      growthChannels: [],
      ownerQuestions: [],
      missingInformation: [],
    } as unknown as BusinessDiscoverySynthesis;

    expect(() => bindDiscoverySynthesisTenant(synthesis, "authenticated-tenant" as TenantId))
      .toThrow("invalid_discovery_synthesis_item");
  });
});
