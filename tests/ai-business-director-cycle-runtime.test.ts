import { describe, expect, it } from "vitest";
import { runAndPersistBusinessDirectorCycle } from "../packages/ai-business-director-cycle/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories, TenantUnitOfWork } from "../packages/ai-business-director-core/src/ports";

const tenantId = "tenant-runtime" as TenantId;
const context: TenantContext = {
  tenantId, actor: { type: "ai", id: "director" }, correlationId: "runtime-cycle",
  now: "2026-12-24T00:00:00.000Z",
};

describe("integrated business cycle runtime", () => {
  it("runs a decision cycle and atomically persists its immutable history", async () => {
    const runs: unknown[] = [];
    const events: unknown[] = [];
    let transactions = 0;
    const repositories = {
      proposals: { get: async () => null },
      cycleRuns: {
        create: async (_ctx: TenantContext, run: unknown) => { runs.push(run); },
        appendEvent: async (_ctx: TenantContext, event: unknown) => { events.push(event); },
      },
    } as unknown as TenantRepositories;
    const unitOfWork = {
      run: async (_ctx: TenantContext, callback: (repositories: TenantRepositories) => Promise<unknown>) => {
        transactions += 1;
        return callback(repositories);
      },
    } as TenantUnitOfWork;
    let id = 0;
    const result = await runAndPersistBusinessDirectorCycle({
      tenantId,
      generatedAt: "2026-12-24T00:00:00.000Z",
      objective: {
        key: "qualified_leads", description: "Increase qualified enquiries",
        weights: { impact: 0.3, speed: 0.15, cost: 0.15, confidence: 0.2, risk: 0.1, effort: 0.1 },
        constraints: { currency: "RUB" },
      },
      opportunityWeights: { impact: 0.4, urgency: 0.3, confidence: 0.2, effort: 0.1 },
      opportunities: [],
      strategyBindings: [],
      planningContext: { availableCapabilities: [], ownerApprovedTaskIds: [], budgetAvailableMinor: 0 },
    }, context, {
      unitOfWork,
      createId: () => {
        id += 1;
        return `550e8400-e29b-41d4-a716-44665544${String(id).padStart(4, "0")}`;
      },
      createAuditEventId: () => "550e8400-e29b-41d4-a716-446655440099",
    });

    expect(result.report.state).toBe("no_opportunities");
    expect(result.persistence.eventCount).toBe(2);
    expect(transactions).toBe(1);
    expect(runs).toHaveLength(1);
    expect(events).toHaveLength(2);
  });

  it("rejects a tenant mismatch before invoking the persistence boundary", async () => {
    let called = false;
    const unitOfWork = {
      run: async () => { called = true; throw new Error("must not be called"); },
    } as unknown as TenantUnitOfWork;
    await expect(runAndPersistBusinessDirectorCycle({
      tenantId,
      generatedAt: "2026-12-24T00:00:00.000Z",
      objective: {
        key: "goal", description: "Goal",
        weights: { impact: 0.3, speed: 0.15, cost: 0.15, confidence: 0.2, risk: 0.1, effort: 0.1 },
        constraints: { currency: "RUB" },
      },
      opportunityWeights: { impact: 0.4, urgency: 0.3, confidence: 0.2, effort: 0.1 },
      opportunities: [], strategyBindings: [],
      planningContext: { availableCapabilities: [], ownerApprovedTaskIds: [], budgetAvailableMinor: 0 },
    }, { ...context, tenantId: "tenant-other" as TenantId }, {
      unitOfWork, createId: () => "550e8400-e29b-41d4-a716-446655440001",
      createAuditEventId: () => "550e8400-e29b-41d4-a716-446655440099",
    })).rejects.toThrow(/tenant does not match/);
    expect(called).toBe(false);
  });
});
