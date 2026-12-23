import { describe, expect, it } from "vitest";
import { persistBusinessCycleProposal } from "../packages/ai-business-director-cycle/src/cycle-persistence";
import type { BusinessCycleReport } from "../packages/ai-business-director-cycle/src/cycle-orchestrator";
import type { AuditEvent, BusinessProposal, CurrencyCode, TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories, TenantUnitOfWork } from "../packages/ai-business-director-core/src/ports";

const tenantId = "tenant-persist" as TenantId;
const proposal: BusinessProposal = {
  id: "550e8400-e29b-41d4-a716-446655440000" as BusinessProposal["id"], tenantId, title: "Improve qualified enquiries",
  problem: "Organic visits do not convert into enquiries.",
  evidence: [{ source: "analytics", observedAt: "2026-12-20T00:00:00.000Z", summary: "Conversion gap." }],
  recommendation: "Review page metadata and enquiry path.",
  scenarios: [{
    name: "Base", description: "Owner-reviewed scenario.",
    estimatedCost: { amountMinor: 5000, currency: "RUB" as CurrencyCode },
    durationDays: 14, confidence: 0.7, assumptions: ["Traffic remains stable."], risks: ["Demand may vary."],
  }],
  requiredCapabilities: ["seo.metadata.draft"],
  successMetrics: [{ key: "qualified_enquiries", target: 5, unit: "count" }],
  stopConditions: ["Stop if enquiry quality declines."], status: "draft", createdAt: "2026-12-24T00:00:00.000Z",
};
const report = {
  tenantId, generatedAt: proposal.createdAt, state: "simulated", opportunityRanking: [], strategyDecision: null,
  selectedCandidateId: "candidate", proposalDraft: proposal, simulation: [], auditTrail: [],
  executionBoundary: "simulation_only_real_actions_require_central_dispatcher", limitations: [],
} as unknown as BusinessCycleReport;
const context: TenantContext = { tenantId, actor: { type: "ai", id: "cycle-engine" }, correlationId: "corr-1", now: "2026-12-24T00:01:00.000Z" };

function mockUow(existing: BusinessProposal | null = null) {
  const created: BusinessProposal[] = [];
  const events: AuditEvent[] = [];
  const repositories = {
    proposals: {
      get: async () => existing ?? created[0] ?? null,
      create: async (_ctx: TenantContext, value: BusinessProposal) => { created.push(value); },
    },
    audit: { append: async (_ctx: TenantContext, event: AuditEvent) => { events.push(event); } },
  } as unknown as TenantRepositories;
  const uow = {
    run: async (_ctx: TenantContext, callback: (repositories: TenantRepositories) => Promise<unknown>) => callback(repositories),
  } as TenantUnitOfWork;
  return { uow, created, events };
}

describe("cycle proposal persistence", () => {
  it("persists only a draft and appends a safe audit event", async () => {
    const mock = mockUow();
    const result = await persistBusinessCycleProposal(report, context, { unitOfWork: mock.uow, createAuditEventId: () => "audit-1" });
    expect(result.outcome).toBe("persisted");
    expect(mock.created).toHaveLength(1);
    expect(mock.created[0].status).toBe("draft");
    expect(mock.events).toHaveLength(1);
    expect(mock.events[0].eventType).toBe("business_cycle.proposal_draft_persisted");
    expect(mock.events[0].safeSummary).not.toContain("Bearer");
  });

  it("is idempotent when the matching draft already exists", async () => {
    const mock = mockUow(proposal);
    const result = await persistBusinessCycleProposal(report, context, { unitOfWork: mock.uow, createAuditEventId: () => "audit-2" });
    expect(result.outcome).toBe("already_persisted");
    expect(mock.created).toHaveLength(0);
    expect(mock.events).toHaveLength(0);
  });

  it("rejects cross-tenant contexts and conflicting proposal IDs", async () => {
    const mock = mockUow();
    await expect(persistBusinessCycleProposal(report, { ...context, tenantId: "tenant-other" as TenantId }, { unitOfWork: mock.uow, createAuditEventId: () => "audit" })).rejects.toThrow(/Cross-tenant/);
    const conflict = mockUow({ ...proposal, title: "Different proposal" });
    await expect(persistBusinessCycleProposal(report, context, { unitOfWork: conflict.uow, createAuditEventId: () => "audit" })).rejects.toThrow(/ID conflict/);
    const changedMetric = mockUow({ ...proposal, successMetrics: [{ key: "qualified_enquiries", target: 99, unit: "count" }] });
    await expect(persistBusinessCycleProposal(report, context, { unitOfWork: changedMetric.uow, createAuditEventId: () => "audit" })).rejects.toThrow(/ID conflict/);
  });

  it("does not persist anything when the cycle has no proposal", async () => {
    const mock = mockUow();
    const result = await persistBusinessCycleProposal({ ...report, proposalDraft: undefined }, context, { unitOfWork: mock.uow, createAuditEventId: () => "audit" });
    expect(result.outcome).toBe("no_proposal");
    expect(mock.created).toHaveLength(0);
  });
});
