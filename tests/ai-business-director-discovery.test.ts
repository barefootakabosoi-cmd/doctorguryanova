import { describe, expect, it } from "vitest";
import { buildDiscoveryPlan } from "../packages/ai-business-director-discovery/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { BusinessProfile } from "../packages/ai-business-director-business-profile/src/business-profile";
import { eventsTicketingDomainPack } from "../packages/ai-business-director-domain-packs/src";

const tenantId = "tenant-a" as TenantId;
const profile: BusinessProfile = {
  schemaVersion: 1, tenantId, profileVersion: 1, updatedAt: "2026-12-24T00:00:00Z",
  identity: { legalOrTradingName: "Example Events", industry: "events", businessModel: "events", websiteUrls: [], locations: [] },
  commercial: { currency: "EUR", offerings: [], salesChannelIds: [], customerSegments: [] },
  measurement: { metricDefinitions: [], observations: [] }, goals: [],
  constraints: [], completeness: { knownUnknowns: [], lastReviewedAt: "2026-12-24T00:00:00Z" },
};
const generatedAt = "2026-12-24T01:00:00Z";
const sources = [
  { provider: "ticketing-demo", capability: "ticketing.sales.read", inputKeys: ["confirmed_ticket_count", "cancellation_and_refund_policy", "net_ticket_sales", "period_days", "refunded_tickets", "paid_tickets", "cohort_period"], requiredScopes: ["sales:read"], maxAgeHours: 24 },
  { provider: "ticketing-demo", capability: "ticketing.inventory.read", inputKeys: ["saleable_inventory"], requiredScopes: ["inventory:read"], maxAgeHours: 12 },
];

describe("business discovery planner", () => {
  it("plans all domain metrics and marks unconnected source inputs missing", () => {
    const plan = buildDiscoveryPlan({ tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [], observations: [], ownerGrantedReadCapabilities: [] });
    expect(plan.coverage.totalInputs).toBeGreaterThan(0);
    expect(plan.coverage.missing).toBeGreaterThan(0);
    expect(plan.inputs.find((item) => item.inputKey === "saleable_inventory")?.status).toBe("missing");
  });

  it("marks data available only with connection, owner grant, scopes and fresh observation", () => {
    const plan = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ tenantId, integrationId: "int-1", provider: "ticketing-demo", status: "connected", grantedScopes: ["sales:read"], capabilities: ["ticketing.sales.read"] }],
      observations: [{ tenantId, inputKey: "confirmed_ticket_count", provider: "ticketing-demo", observedAt: "2026-12-24T00:30:00Z" }],
      ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(plan.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("available");
    expect(plan.inputs.find((item) => item.inputKey === "cancellation_and_refund_policy")?.status).toBe("missing");
  });

  it("distinguishes stale observations and missing owner permission", () => {
    const baseConnection = { tenantId, integrationId: "int-1", provider: "ticketing-demo", status: "connected" as const, grantedScopes: ["sales:read"], capabilities: ["ticketing.sales.read"] };
    const stale = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [baseConnection],
      observations: [{ tenantId, inputKey: "confirmed_ticket_count", provider: "ticketing-demo", observedAt: "2026-12-20T00:00:00Z" }],
      ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(stale.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("stale");
    const blocked = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [baseConnection],
      observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["tickets_sold"],
    });
    expect(blocked.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("blocked_by_permission");
    const providerCapabilityMissing = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ ...baseConnection, capabilities: [] }],
      observations: [], ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(providerCapabilityMissing.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("blocked_by_permission");
  });

  it("rejects cross-tenant inputs and unknown metrics", () => {
    expect(() => buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ tenantId: "tenant-b" as TenantId, integrationId: "int-2", provider: "ticketing-demo", status: "connected", grantedScopes: [], capabilities: [] }],
      observations: [], ownerGrantedReadCapabilities: [],
    })).toThrow(/Cross-tenant/);
    expect(() => buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [], observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["not-a-metric"],
    })).toThrow(/unknown domain metric/);
  });

  it("does not invent zero values and identifies unsupported inputs", () => {
    const plan = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt,
      sources: [], connections: [], observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["ticket_revenue"],
    });
    expect(plan.inputs.find((item) => item.inputKey === "recognized_revenue")?.status).toBe("unsupported");
    expect(plan.inputs.find((item) => item.inputKey === "recognized_revenue")).not.toHaveProperty("value");
  });
});


import { runBusinessDiscovery, type BusinessDiscoveryContext, type BusinessDiscoverySource, type BusinessInsightSynthesizer } from "../packages/ai-business-director-discovery/src";
import type { BusinessOpportunity } from "../packages/ai-business-director-opportunities/src/opportunity-engine";
import type { StrategyCandidate, StrategyObjective } from "../packages/ai-business-director-strategy/src/strategy-engine";

const discoveryGeneratedAt = "2026-12-27T10:00:00.000Z";
const discoveryContext: BusinessDiscoveryContext = {
  businessName: "Example Studio", industry: "creative services", businessModel: "services",
  offers: ["Expert consultation"], targetAudiences: ["Adults"], geographies: ["Moscow"],
  ownerGoals: ["Increase qualified enquiries"], constraints: ["No unapproved spending"], currency: "RUB",
};
const discoveryEvidence = { source: "public-site", observedAt: "2026-12-27T09:00:00.000Z", summary: "The business offers one clearly described service." };
const discoveryOpportunity: BusinessOpportunity = {
  id: "opp-discovery-1", tenantId, category: "growth", title: "Test expert partnerships", description: "Partnerships may extend qualified reach.",
  detectedAt: discoveryGeneratedAt, status: "validated",
  assessment: { impact: 70, urgency: 40, confidence: 55, effort: 30, reversibility: "easy" },
  affectedMetricKeys: ["qualified_leads"], evidence: [discoveryEvidence], assumptions: ["The partner audience overlaps."],
  risks: ["Partner audience fit may be weak."], suggestedNextStep: "Validate audience overlap.",
};
const discoveryCandidate: StrategyCandidate = {
  id: "partner-pilot", tenantId, title: "Run a partner pilot", summary: "Test one low-cost partnership.",
  impactScore: 60, confidence: 0.55, estimatedCostMinor: 0, currency: "RUB", durationDays: 30,
  effortScore: 25, riskScore: 20, requiredCapabilities: ["partner.research.read"], evidence: [discoveryEvidence],
  assumptions: ["A suitable partner can be identified."], risks: ["No partner may accept."],
};
const discoveryObjective: StrategyObjective = {
  key: "qualified_leads", description: "Increase qualified enquiries",
  weights: { impact: 0.3, speed: 0.15, cost: 0.15, confidence: 0.2, risk: 0.1, effort: 0.1 },
  constraints: { currency: "RUB", maxDurationDays: 90, minimumConfidence: 0.3, allowedCapabilities: ["partner.research.read"] },
};
const discoverySource: BusinessDiscoverySource = {
  id: "public-site", capabilities: ["business.profile.read"],
  async collect() { return [{ id: "obs-discovery-1", tenantId, ...discoveryEvidence, collectedAt: discoveryGeneratedAt, dataClass: "public_business" }]; },
};
const discoverySynthesizer: BusinessInsightSynthesizer = {
  async synthesize() {
    return {
      opportunities: [discoveryOpportunity], strategyCandidates: [discoveryCandidate],
      growthChannels: [{
        id: "channel-1", tenantId, type: "strategic_partners", title: "Expert partnerships",
        rationale: "The offer is expertise-led.", targetAudience: "Relevant professional audiences",
        suggestedExperiment: "Interview three potential partners before any outreach campaign.",
        durationDays: 30, confidence: 0.55, evidence: [discoveryEvidence],
        assumptions: ["Audience overlap exists."], risks: ["Partner fit is unverified."],
      }],
      ownerQuestions: ["Which audiences are most valuable?"], missingInformation: ["Current referral share"],
    };
  },
};

describe("autonomous evidence-backed business discovery", () => {
  const weights = { impact: 0.35, urgency: 0.2, confidence: 0.3, effort: 0.15 };
  const run = (sources: BusinessDiscoverySource[] = [discoverySource], synthesizer: BusinessInsightSynthesizer = discoverySynthesizer) =>
    runBusinessDiscovery({ tenantId, generatedAt: discoveryGeneratedAt, context: discoveryContext, sources, synthesizer, opportunityWeights: weights, strategyObjective: discoveryObjective });

  it("collects evidence, synthesizes opportunities and discovers non-obvious growth channels", async () => {
    const report = await run();
    expect(report.observations).toHaveLength(1);
    expect(report.opportunityRanking[0].eligibleForStrategy).toBe(true);
    expect(report.strategyDecision.recommendedCandidateId).toBe("partner-pilot");
    expect(report.growthChannels[0].type).toBe("strategic_partners");
    expect(report.ownerQuestions).toContain("Which audiences are most valuable?");
  });

  it("rejects cross-tenant observations and personal or patient data", async () => {
    const crossTenant: BusinessDiscoverySource = { ...discoverySource, async collect() { return [{ id: "obs-x", tenantId: "other" as TenantId, ...discoveryEvidence, collectedAt: discoveryGeneratedAt, dataClass: "public_business" }]; } };
    await expect(run([crossTenant])).rejects.toThrow(/Cross-tenant/);
    const patient: BusinessDiscoverySource = { ...discoverySource, async collect() { return [{ id: "obs-p", tenantId, ...discoveryEvidence, collectedAt: "2026-12-27T10:00:00.000Z", dataClass: "personal_or_patient" }]; } };
    await expect(run([patient])).rejects.toThrow(/patient data/);
  });

  it("rejects model-invented evidence and write-capable discovery sources", async () => {
    const invented: BusinessInsightSynthesizer = { async synthesize() { return { opportunities: [{ ...discoveryOpportunity, evidence: [{ ...discoveryEvidence, summary: "Invented fact" }] }], strategyCandidates: [], growthChannels: [], ownerQuestions: [], missingInformation: [] }; } };
    await expect(run([discoverySource], invented)).rejects.toThrow(/not present/);
    const writeSource: BusinessDiscoverySource = { ...discoverySource, capabilities: ["ads.campaign.write"] };
    await expect(run([writeSource])).rejects.toThrow(/read-only/);
  });

  it("does not claim a strategy when no evidence-backed opportunities exist", async () => {
    const empty: BusinessInsightSynthesizer = { async synthesize() { return { opportunities: [], strategyCandidates: [], growthChannels: [], ownerQuestions: [], missingInformation: ["No analytics connection"] }; } };
    const report = await run([], empty);
    expect(report.strategyDecision.decision).toBe("no_viable_option");
    expect(report.limitations.some((item) => item.includes("No usable business observations"))).toBe(true);
  });
});
