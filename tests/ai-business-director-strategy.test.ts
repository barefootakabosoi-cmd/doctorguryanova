import { describe, expect, it } from "vitest";
import { rankStrategicOptions, type StrategyCandidate, type StrategyObjective } from "../packages/ai-business-director-strategy/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
const tenantId = "tenant-strategy" as TenantId;
const objective: StrategyObjective = {
  key: "qualified_leads", description: "Increase qualified enquiries",
  weights: { impact: 0.3, speed: 0.15, cost: 0.15, confidence: 0.2, risk: 0.1, effort: 0.1 },
  constraints: { maxBudgetMinor: 1000000, currency: "RUB", maxDurationDays: 90, minimumConfidence: 0.3, allowedCapabilities: ["seo.page.read", "seo.metadata.draft"] },
};
const candidate = (overrides: Partial<StrategyCandidate> = {}): StrategyCandidate => ({
  id: "organic-seo", tenantId, title: "Improve existing SEO pages", summary: "Review page intent and metadata",
  impactScore: 70, confidence: 0.65, estimatedCostMinor: 0, currency: "RUB",
  durationDays: 45, effortScore: 30, riskScore: 20,
  requiredCapabilities: ["seo.page.read", "seo.metadata.draft"],
  evidence: [{ source: "gsc", observedAt: "2026-12-24", summary: "Search data available" }],
  assumptions: ["The current inventory is complete."], risks: ["SERP changes can offset gains."],
  ...overrides,
});
describe("portable strategy engine", () => {
  it("ranks candidates against owner-defined weights and hard constraints", () => {
    const result = rankStrategicOptions({ tenantId, objective, candidates: [
      candidate(), candidate({ id: "paid-ads", title: "Paid campaign", estimatedCostMinor: 2000000, requiredCapabilities: ["ads.spend"] }),
    ] });
    expect(result.decision).toBe("recommend");
    expect(result.recommendedCandidateId).toBe("organic-seo");
    expect(result.rankedOptions.find((option) => option.candidateId === "paid-ads")?.eligible).toBe(false);
  });
  it("returns no recommendation when every option violates owner limits", () => {
    const result = rankStrategicOptions({ tenantId, objective, candidates: [candidate({ estimatedCostMinor: 5000000 })] });
    expect(result.decision).toBe("no_viable_option");
    expect(result.recommendedCandidateId).toBeUndefined();
  });
  it("rejects malformed evidence timestamps", () => {
    expect(() => rankStrategicOptions({ tenantId, objective, candidates: [candidate({ evidence: [{ source: "gsc", observedAt: "not-a-date", summary: "Invalid timestamp" }] })] })).toThrow(/valid observation timestamp/);
  });
  it("does not recommend a candidate without evidence, assumptions and risks", () => {
    const result = rankStrategicOptions({ tenantId, objective, candidates: [candidate({ evidence: [], assumptions: [], risks: [] })] });
    expect(result.decision).toBe("no_viable_option");
    expect(result.rankedOptions[0].disqualifiers).toHaveLength(3);
  });
  it("normalizes relative costs from the candidate set when no budget ceiling is set", () => {
    const noBudget: StrategyObjective = { ...objective, constraints: { currency: "RUB" } };
    const result = rankStrategicOptions({ tenantId, objective: noBudget, candidates: [
      candidate({ id: "free", estimatedCostMinor: 0 }),
      candidate({ id: "paid", estimatedCostMinor: 500000 }),
    ] });
    expect(result.rankedOptions.find((option) => option.candidateId === "free")?.scoreBreakdown.cost).toBe(100);
    expect(result.rankedOptions.find((option) => option.candidateId === "paid")?.scoreBreakdown.cost).toBe(0);
  });
  it("rejects cross-tenant candidates and invalid objective weights", () => {
    expect(() => rankStrategicOptions({ tenantId, objective, candidates: [candidate({ tenantId: "other-tenant" as TenantId })] })).toThrow(/Cross-tenant/);
    expect(() => rankStrategicOptions({ tenantId, objective: { ...objective, weights: { ...objective.weights, impact: 0.9 } }, candidates: [] })).toThrow(/sum to 1/);
  });
  it("does not describe scores as forecasts and surfaces missing evidence", () => {
    const result = rankStrategicOptions({ tenantId, objective, candidates: [candidate({ evidence: [], assumptions: [], risks: [] })] });
    expect(result.limitations.some((item) => item.includes("not forecasts"))).toBe(true);
    expect(result.limitations.some((item) => item.includes("no evidence"))).toBe(true);
  });
});
