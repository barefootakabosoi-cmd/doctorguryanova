import { describe, expect, it } from "vitest";
import { buildOwnerConsoleOverview, type OwnerConsoleInput } from "../packages/ai-business-director-owner-console/src";

const base: OwnerConsoleInput = {
  tenantId: "tenant-a",
  generatedAt: "2026-12-24T10:00:00.000Z",
  opportunities: [
    { tenantId: "tenant-a", id: "low", title: "Low", impact: 0.2, confidence: 0.8, status: "open", detectedAt: "2026-12-23T10:00:00.000Z" },
    { tenantId: "tenant-a", id: "high", title: "High", impact: 0.9, confidence: 0.7, status: "open", detectedAt: "2026-12-22T10:00:00.000Z" },
  ],
  proposals: [{ tenantId: "tenant-a", id: "p1", title: "Review", status: "awaiting_approval", createdAt: "2026-12-23T10:00:00.000Z", estimatedCostMinor: 1200, currency: "RUB" }],
  executions: [
    { tenantId: "tenant-a", id: "e1", status: "running", createdAt: "2026-12-24T09:00:00.000Z", safeSummary: "Bearer abc123" },
    { tenantId: "tenant-a", id: "e2", status: "verification_failed", createdAt: "2026-12-23T09:00:00.000Z" },
  ],
  integrations: [{ tenantId: "tenant-a", id: "i1", provider: "demo", status: "connected" }],
  budgets: [{ tenantId: "tenant-a", id: "b1", currency: "RUB", limitMinor: 10000, committedMinor: 2000, spentMinor: 1000 }],
  alerts: [],
};

describe("Owner Console overview", () => {
  it("creates deterministic overview counts and sorts highest-impact opportunities first", () => {
    const result = buildOwnerConsoleOverview(base);
    expect(result.counts.openOpportunities).toBe(2);
    expect(result.counts.proposalsAwaitingApproval).toBe(1);
    expect(result.counts.activeExecutions).toBe(1);
    expect(result.counts.failedExecutions).toBe(1);
    expect(result.opportunities[0].id).toBe("high");
    expect(result.budgets[0].remainingMinor).toBe(7000);
    expect(result.status).toBe("attention");
  });

  it("redacts secrets from execution summaries", () => {
    const result = buildOwnerConsoleOverview(base);
    expect(result.recentExecutions[0].safeSummary).toContain("Bearer [REDACTED]");
    expect(result.recentExecutions[0].safeSummary).not.toContain("abc123");
  });

  it("rejects cross-tenant records rather than silently filtering them", () => {
    const input = { ...base, budgets: [{ ...base.budgets[0], tenantId: "tenant-b" }] };
    expect(() => buildOwnerConsoleOverview(input)).toThrow(/Cross-tenant/);
  });

  it("marks budget overcommitment critical", () => {
    const input = { ...base, budgets: [{ ...base.budgets[0], spentMinor: 9000 }] };
    expect(buildOwnerConsoleOverview(input).status).toBe("critical");
  });

  it("rejects invalid money and confidence values", () => {
    const badBudget = { ...base, budgets: [{ ...base.budgets[0], limitMinor: 1.5 }] };
    expect(() => buildOwnerConsoleOverview(badBudget)).toThrow(/Invalid budget limit/);
    const badOpportunity = { ...base, opportunities: [{ ...base.opportunities[0], confidence: 2 }] };
    expect(() => buildOwnerConsoleOverview(badOpportunity)).toThrow(/confidence/);
  });

  it("does not imply a healthy state when timestamps are malformed", () => {
    const input = { ...base, executions: [{ ...base.executions[0], createdAt: "yesterday" }] };
    const result = buildOwnerConsoleOverview(input);
    expect(result.status).toBe("unknown");
    expect(result.dataQuality.complete).toBe(false);
  });
  it("shows forecast calibration without overstating an empty sample", () => {
    const input = {
      ...base,
      forecastLearning: {
        tenantId: "tenant-a",
        evaluatedCount: 0,
        meanAbsoluteError: null,
        meanAbsolutePercentageError: null,
        intervalCoverage: null,
        excludedLegacyForecasts: 2,
        limitations: ["No completed forecast horizons have observations."],
      },
    };
    const result = buildOwnerConsoleOverview(input);
    expect(result.forecastLearning?.evaluatedCount).toBe(0);
    expect(result.forecastLearning?.meanAbsoluteError).toBeNull();
    expect(result.dataQuality.warnings).toContain("Forecast accuracy is not yet measurable: no completed forecast has an actual result.");
    expect(result.dataQuality.warnings).toContain("Some legacy forecasts were excluded from accuracy evaluation.");
  });

  it("rejects cross-tenant forecast learning summaries and invalid coverage", () => {
    const crossTenant = {
      ...base,
      forecastLearning: {
        tenantId: "tenant-b",
        evaluatedCount: 1,
        meanAbsoluteError: 2,
        meanAbsolutePercentageError: 0.1,
        intervalCoverage: 0.8,
        excludedLegacyForecasts: 0,
        limitations: [],
      },
    };
    expect(() => buildOwnerConsoleOverview(crossTenant)).toThrow(/Cross-tenant/);
    const invalidCoverage = {
      ...base,
      forecastLearning: {
        ...crossTenant.forecastLearning,
        tenantId: "tenant-a",
        intervalCoverage: 1.2,
      },
    };
    expect(() => buildOwnerConsoleOverview(invalidCoverage)).toThrow(/interval coverage/);
  });

  it("shows recent cycle history in newest-first order and keeps simulation distinct", () => {
    const input = {
      ...base,
      cycleRuns: [
        { tenantId: "tenant-a", id: "older", state: "simulated" as const, generatedAt: "2026-12-22T10:00:00.000Z", completedAt: "2026-12-22T10:01:00.000Z", eventCount: 4 },
        { tenantId: "tenant-a", id: "newer", state: "awaiting_owner_approval" as const, generatedAt: "2026-12-23T10:00:00.000Z", completedAt: "2026-12-23T10:01:00.000Z", proposalId: "draft-1", eventCount: 2 },
      ],
    };
    const result = buildOwnerConsoleOverview(input);
    expect(result.cycleRuns.map(run => run.id)).toEqual(["newer", "older"]);
    expect(result.cycleRuns[0].proposalId).toBe("draft-1");
    expect(result.cycleRuns[1].state).toBe("simulated");
  });

  it("rejects cross-tenant cycle history and invalid event counts", () => {
    const crossTenant = { ...base, cycleRuns: [{
      tenantId: "tenant-b", id: "foreign", state: "simulated" as const,
      generatedAt: "2026-12-23T10:00:00.000Z", completedAt: "2026-12-23T10:01:00.000Z", eventCount: 1,
    }] };
    expect(() => buildOwnerConsoleOverview(crossTenant)).toThrow(/Cross-tenant/);
    const invalidCount = { ...base, cycleRuns: [{
      tenantId: "tenant-a", id: "bad", state: "simulated" as const,
      generatedAt: "2026-12-23T10:00:00.000Z", completedAt: "2026-12-23T10:01:00.000Z", eventCount: -1,
    }] };
    expect(() => buildOwnerConsoleOverview(invalidCount)).toThrow(/event count/);
  });

});
