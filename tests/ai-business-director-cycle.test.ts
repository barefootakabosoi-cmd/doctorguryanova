import { describe, expect, it } from "vitest";
import { runBusinessDirectorCycle, LocalBusinessCycleSimulator, type BusinessCycleInput } from "../packages/ai-business-director-cycle/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
const tenantId = "tenant-a" as TenantId;
const opportunity = {
  id: "seo-opportunity", tenantId, category: "growth" as const, title: "Improve organic search CTR",
  description: "Search impressions exist but click-through is low.", detectedAt: "2026-12-20T00:00:00.000Z",
  status: "validated" as const, assessment: { impact: 80, urgency: 70, confidence: 90, effort: 20, reversibility: "easy" as const },
  affectedMetricKeys: ["search_ctr"], evidence: [{ source: "search-console", observedAt: "2026-12-20T00:00:00.000Z", summary: "High impressions and low CTR." }],
  assumptions: ["The query mix remains broadly stable."], risks: ["CTR may vary by season."], suggestedNextStep: "Review page titles and descriptions.",
};
const candidate = {
  id: "metadata-review", tenantId, title: "Review SEO metadata", summary: "Prepare and review metadata changes for high-impression pages.",
  impactScore: 80, confidence: 0.8, estimatedCostMinor: 10000, currency: "RUB", durationDays: 14, effortScore: 25, riskScore: 10,
  requiredCapabilities: ["seo.metadata.draft"], evidence: [{ source: "search-console", observedAt: "2026-12-20T00:00:00.000Z", summary: "Search query and page performance." }],
  assumptions: ["The doctor reviews all medical-page wording."], risks: ["Metadata changes may not improve CTR."],
};
const workflow = {
  id: "seo-workflow", tenantId, title: "SEO metadata review", currency: "RUB", budgetLimitMinor: 20000,
  tasks: [
    { id: "audit", tenantId, title: "Review evidence", dependsOn: [], requiredCapabilities: ["seo.read"], estimatedCostMinor: 0, currency: "RUB", requiresOwnerApproval: false, irreversible: false, successCriteria: ["Evidence reviewed"], stopConditions: [] },
    { id: "draft", tenantId, title: "Prepare metadata draft", dependsOn: ["audit"], requiredCapabilities: ["seo.metadata.draft"], estimatedCostMinor: 10000, currency: "RUB", requiresOwnerApproval: true, irreversible: false, successCriteria: ["Draft created"], stopConditions: ["Medical reviewer rejects wording"] },
  ],
};
const input: BusinessCycleInput = {
  tenantId, generatedAt: "2026-12-24T00:00:00.000Z",
  objective: { key: "organic-growth", description: "Improve organic search performance responsibly.",
    weights: { impact: 0.3, speed: 0.1, cost: 0.1, confidence: 0.2, risk: 0.2, effort: 0.1 },
    constraints: { maxBudgetMinor: 20000, currency: "RUB", maxDurationDays: 30, minimumConfidence: 0.5, allowedCapabilities: ["seo.read", "seo.metadata.draft"] } },
  opportunityWeights: { impact: 0.35, urgency: 0.2, confidence: 0.3, effort: 0.15 },
  opportunities: [opportunity], strategyBindings: [{ opportunityId: opportunity.id, candidate, workflow, successMetrics: [{ key: "search_ctr", baseline: 1.2, target: 1.8, unit: "percent" }], stopConditions: ["Stop if qualified enquiries decline."] }],
  planningContext: { availableCapabilities: ["seo.read", "seo.metadata.draft"], ownerApprovedTaskIds: [], budgetAvailableMinor: 20000 },
};
describe("end-to-end AI Business Director cycle", () => {
  it("runs discovery, strategy, workflow planning and local simulation with approval gates", async () => {
    const report = await runBusinessDirectorCycle(input);
    expect(report.state).toBe("awaiting_owner_approval");
    expect(report.opportunityRanking[0].eligibleForStrategy).toBe(true);
    expect(report.selectedCandidateId).toBe("metadata-review");
    expect(report.proposalDraft?.status).toBe("draft");
    expect(report.proposalDraft?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(report.proposalDraft?.successMetrics[0].target).toBe(1.8);
    expect(report.auditTrail.map(x => x.event)).toContain("proposal.drafted");
    expect(report.workflowPlan?.orderedTasks.map(x => x.state)).toEqual(["ready", "awaiting_approval"]);
    expect(report.simulation).toHaveLength(2);
    expect(report.simulation[0].state).toBe("simulated");
    expect(report.simulation[1].state).toBe("blocked");
    expect(report.simulation[0].verified).toBe(true);
    expect(report.executionBoundary).toContain("central_dispatcher");
    expect(report.auditTrail.map(x => x.event)).toContain("simulation.verified");
  });
  it("simulates gated tasks only after explicit owner approval", async () => {
    const report = await runBusinessDirectorCycle({ ...input, planningContext: { ...input.planningContext, ownerApprovedTaskIds: ["draft"] } });
    expect(report.state).toBe("simulated");
    expect(report.simulation).toHaveLength(2);
    expect(report.simulation.every(x => x.verified)).toBe(true);
  });
  it("rejects strategy candidates from ineligible opportunities", async () => {
    const report = await runBusinessDirectorCycle({ ...input, opportunities: [{ ...opportunity, evidence: [] }] });
    expect(report.state).toBe("no_viable_strategy");
    expect(report.strategyDecision?.decision).toBe("no_viable_option");
  });
  it("rejects cross-tenant bindings and unknown opportunity references", async () => {
    await expect(runBusinessDirectorCycle({ ...input, strategyBindings: [{ ...input.strategyBindings[0], candidate: { ...candidate, tenantId: "tenant-b" as TenantId } }] })).rejects.toThrow(/Cross-tenant/);
    await expect(runBusinessDirectorCycle({ ...input, strategyBindings: [{ ...input.strategyBindings[0], opportunityId: "unknown" }] })).rejects.toThrow(/unknown opportunity/);
  });
  it("requires the selected workflow to implement every declared strategy capability", async () => {
    const incompleteWorkflow = { ...workflow, tasks: [{ ...workflow.tasks[0], requiredCapabilities: ["seo.read"] }] };
    await expect(runBusinessDirectorCycle({
      ...input,
      strategyBindings: [{ ...input.strategyBindings[0], workflow: incompleteWorkflow }],
    })).rejects.toThrow(/does not represent all strategy capabilities/);
    const wrongCurrency = { ...workflow, currency: "EUR" };
    await expect(runBusinessDirectorCycle({
      ...input,
      strategyBindings: [{ ...input.strategyBindings[0], workflow: wrongCurrency }],
    })).rejects.toThrow(/currencies must match/);
  });
  it("requires explicit success metrics and stop conditions before creating a proposal", async () => {
    await expect(runBusinessDirectorCycle({
      ...input,
      strategyBindings: [{ ...input.strategyBindings[0], successMetrics: [] }],
    })).rejects.toThrow(/success metrics/);
    await expect(runBusinessDirectorCycle({
      ...input,
      strategyBindings: [{ ...input.strategyBindings[0], stopConditions: [" "] }],
    })).rejects.toThrow(/stop conditions/);
  });
  it("evaluates forecast learning in the same tenant-scoped cycle", async () => {
    const forecast = { tenantId, id: "forecast-1", metricKey: "leads", unit: "count", predictedValue: 10, lowerBound: 8, upperBound: 12, confidence: 0.7,
      issuedAt: "2026-12-01T00:00:00.000Z", horizonEndsAt: "2026-12-10T00:00:00.000Z", evidenceReferences: ["analytics:source"], assumptions: ["traffic stable"] };
    const observation = { tenantId, forecastId: "forecast-1", metricKey: "leads", unit: "count", actualValue: 9, observedAt: "2026-12-11T00:00:00.000Z", sourceReference: "analytics:actual" };
    const report = await runBusinessDirectorCycle({ ...input, forecasts: [forecast], observations: [observation] });
    expect(report.forecastLearning?.meanAbsoluteError).toBe(1);
    expect(report.auditTrail.map(x => x.event)).toContain("learning.forecasts_evaluated");
  });
  it("rejects simulator references bound to another tenant", async () => {
    const simulator = new LocalBusinessCycleSimulator();
    const ref = await simulator.simulate({ tenantId, workflowId: "workflow", taskId: "task", taskTitle: "Test", requiredCapabilities: [], estimatedCostMinor: 0, currency: "RUB" });
    const result = await simulator.verify({ tenantId: "tenant-b" as TenantId, workflowId: "workflow", taskId: "task", simulationReference: ref.simulationReference });
    expect(result.verified).toBe(false);
  });
});
