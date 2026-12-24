import { describe, expect, it } from "vitest";
import { rankOpportunities, type BusinessOpportunity } from "../packages/ai-business-director-opportunities/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
const tenantId = "opportunity-tenant" as TenantId;
const opportunity = (overrides: Partial<BusinessOpportunity> = {}): BusinessOpportunity => ({
  id: "opp-1", tenantId, category: "growth", title: "Improve qualified demand", description: "Search visibility exists but qualified enquiry conversion is unclear.",
  detectedAt: "2026-12-24T10:00:00Z", status: "validated",
  assessment: { impact: 70, urgency: 60, confidence: 55, effort: 30, reversibility: "easy" },
  affectedMetricKeys: ["qualified_leads"], evidence: [{ source: "analytics", observedAt: "2026-12-23", summary: "Observed search sessions" }],
  assumptions: ["Tracking is configured consistently."], risks: ["Traffic may not convert to enquiries."],
  suggestedNextStep: "Validate the enquiry funnel.", ...overrides,
});
const weights = { impact: 0.35, urgency: 0.25, confidence: 0.25, effort: 0.15 };
describe("business opportunity triage", () => {
  it("ranks opportunities deterministically with explainable score components", () => {
    const ranked = rankOpportunities({ tenantId, opportunities: [opportunity(), opportunity({ id: "opp-2", assessment: { impact: 90, urgency: 80, confidence: 80, effort: 10, reversibility: "moderate" } })], weights });
    expect(ranked[0].opportunityId).toBe("opp-2");
    expect(ranked[0].eligibleForStrategy).toBe(true);
    expect(ranked[0].scoreBreakdown.effort).toBe(90);
  });
  it("rejects cross-tenant records, duplicate IDs and invalid weights", () => {
    expect(() => rankOpportunities({ tenantId, opportunities: [opportunity({ tenantId: "other" as TenantId })], weights })).toThrow(/Cross-tenant/);
    expect(() => rankOpportunities({ tenantId, opportunities: [opportunity(), opportunity()], weights })).toThrow(/Duplicate/);
    expect(() => rankOpportunities({ tenantId, opportunities: [], weights: { ...weights, impact: 2 } })).toThrow(/sum to 1/);
  });
  it("blocks opportunities without evidence or explicit assumptions and risks", () => {
    const result = rankOpportunities({ tenantId, opportunities: [opportunity({ evidence: [], assumptions: [], risks: [] })], weights });
    expect(result[0].eligibleForStrategy).toBe(false);
    expect(result[0].blockers).toHaveLength(3);
  });
  it("does not promote dismissed or resolved opportunities into strategy", () => {
    const result = rankOpportunities({ tenantId, opportunities: [opportunity({ status: "dismissed" })], weights });
    expect(result[0].eligibleForStrategy).toBe(false);
  });
});
