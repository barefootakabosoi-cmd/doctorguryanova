import { describe, expect, it } from "vitest";
import { persistBusinessCycleHistory, persistBusinessCycleResult } from "../packages/ai-business-director-cycle/src/cycle-history-persistence";
import type { BusinessCycleReport } from "../packages/ai-business-director-cycle/src/cycle-orchestrator";
import type { BusinessProposal, TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories, TenantUnitOfWork } from "../packages/ai-business-director-core/src/ports";

const tenantId = "tenant-history" as TenantId;
const proposalId = "550e8400-e29b-41d4-a716-446655440000";
const proposal = { id: proposalId, tenantId, status: "draft" } as BusinessProposal;
const report = {
  tenantId,
  generatedAt: "2026-12-24T00:00:00.000Z",
  state: "simulated",
  proposalDraft: proposal,
  selectedCandidateId: "candidate-1",
  limitations: ["Authorization note: client_secret=hidden-secret"],
  auditTrail: [
    { event: "cycle.started", entityId: String(tenantId), summary: "Started.", occurredAt: "2026-12-24T00:00:00.000Z" },
    { event: "simulation.verified", entityId: "task-1", summary: "Simulation verified; token=secret-value", occurredAt: "2026-12-24T00:01:00.000Z" },
  ],
} as unknown as BusinessCycleReport;
const context: TenantContext = { tenantId, actor: { type: "ai", id: "director" }, correlationId: "cycle-correlation", now: "2026-12-24T00:02:00.000Z" };

function fixture(existingProposal: BusinessProposal | null = proposal) {
  const runs: unknown[] = [];
  const events: unknown[] = [];
  const repositories = {
    proposals: { get: async () => existingProposal },
    cycleRuns: {
      create: async (_ctx: TenantContext, run: unknown) => { runs.push(run); },
      appendEvent: async (_ctx: TenantContext, event: unknown) => { events.push(event); },
    },
  } as unknown as TenantRepositories;
  const unitOfWork = {
    run: async (_ctx: TenantContext, callback: (repositories: TenantRepositories) => Promise<unknown>) => callback(repositories),
  } as TenantUnitOfWork;
  let id = 0;
  const createId = () => {
    id += 1;
    return id === 1 ? "550e8400-e29b-41d4-a716-446655440001" : `550e8400-e29b-41d4-a716-44665544${String(id).padStart(4, "0")}`;
  };
  return { runs, events, unitOfWork, createId };
}

describe("business cycle history persistence", () => {
  it("persists immutable run snapshot and ordered sanitized events", async () => {
    const f = fixture();
    const result = await persistBusinessCycleHistory(report, context, f);
    expect(result).toMatchObject({ outcome: "persisted", eventCount: 2 });
    expect(f.runs).toHaveLength(1);
    expect(f.events).toHaveLength(2);
    expect(f.events[0]).toMatchObject({ sequence: 1, event: "cycle.started" });
    expect(f.events[1]).toMatchObject({ sequence: 2, summary: "Simulation verified; token=[REDACTED]" });
    const saved = f.runs[0] as { report: { auditTrail: Array<{ summary: string }>; limitations: string[] } };
    expect(saved.report.auditTrail[1].summary).toBe("Simulation verified; token=[REDACTED]");
    expect(saved.report.limitations[0]).toBe("Authorization note: client_secret=[REDACTED]");
  });

  it("requires the proposal draft to be persisted before linking history", async () => {
    const f = fixture(null);
    await expect(persistBusinessCycleHistory(report, context, f)).rejects.toThrow(/Persist the draft proposal/);
    expect(f.runs).toHaveLength(0);
  });

  it("rejects cross-tenant history and invalid generated IDs", async () => {
    const f = fixture();
    await expect(persistBusinessCycleHistory(report, { ...context, tenantId: "tenant-other" as TenantId }, f)).rejects.toThrow(/Cross-tenant/);
    await expect(persistBusinessCycleHistory(report, context, { ...f, createId: () => "not-a-uuid" })).rejects.toThrow(/UUIDv4/);
  });
  it("atomically persists the draft proposal, audit event and cycle history in one tenant transaction", async () => {
    const createdProposals: BusinessProposal[] = [];
    const auditEvents: unknown[] = [];
    const runs: unknown[] = [];
    const events: unknown[] = [];
    let transactionCount = 0;
    const repositories = {
      proposals: {
        get: async () => null,
        create: async (_ctx: TenantContext, item: BusinessProposal) => { createdProposals.push(item); },
      },
      audit: { append: async (_ctx: TenantContext, item: unknown) => { auditEvents.push(item); } },
      cycleRuns: {
        create: async (_ctx: TenantContext, item: unknown) => { runs.push(item); },
        appendEvent: async (_ctx: TenantContext, item: unknown) => { events.push(item); },
      },
    } as unknown as TenantRepositories;
    const unitOfWork = {
      run: async (_ctx: TenantContext, callback: (repositories: TenantRepositories) => Promise<unknown>) => {
        transactionCount += 1;
        return callback(repositories);
      },
    } as TenantUnitOfWork;
    let id = 0;
    const result = await persistBusinessCycleResult(report, context, {
      unitOfWork,
      createId: () => {
        id += 1;
        return `550e8400-e29b-41d4-a716-44665544${String(id).padStart(4, "0")}`;
      },
      createAuditEventId: () => "550e8400-e29b-41d4-a716-446655440099",
    });
    expect(result.proposalOutcome).toBe("persisted");
    expect(transactionCount).toBe(1);
    expect(createdProposals).toHaveLength(1);
    expect(auditEvents).toHaveLength(1);
    expect(runs).toHaveLength(1);
    expect(events).toHaveLength(2);
  });

});
