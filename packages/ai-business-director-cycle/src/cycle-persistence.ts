import type { BusinessProposal, AuditEvent } from "../../ai-business-director-core/src/contracts";
import type { TenantContext, TenantUnitOfWork } from "../../ai-business-director-core/src/ports";
import type { BusinessCycleReport } from "./cycle-orchestrator";

export interface PersistCycleProposalDependencies {
  unitOfWork: TenantUnitOfWork;
  createAuditEventId(): string;
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}

export type PersistCycleProposalResult =
  | { outcome: "no_proposal" }
  | { outcome: "persisted"; proposalId: string }
  | { outcome: "already_persisted"; proposalId: string };

/**
 * Persists only the draft proposal produced by the cycle and a safe audit event.
 * It does not approve the proposal, activate a workflow or dispatch any action.
 */
export async function persistBusinessCycleProposal(
  report: BusinessCycleReport,
  context: TenantContext,
  dependencies: PersistCycleProposalDependencies,
): Promise<PersistCycleProposalResult> {
  const proposal = report.proposalDraft;
  if (!proposal) return { outcome: "no_proposal" };
  if (context.tenantId !== report.tenantId || proposal.tenantId !== context.tenantId) {
    throw new Error("Cross-tenant cycle proposal persistence rejected.");
  }
  if (proposal.status !== "draft") throw new Error("Only draft proposals can be persisted by the cycle adapter.");

  return dependencies.unitOfWork.run(context, async repositories => {
    const existing = await repositories.proposals.get(context, proposal.id);
    if (existing) {
      const sameDraft = canonical(existing) === canonical(proposal);
      if (!sameDraft) throw new Error("Proposal ID conflict: an existing record does not match this draft.");
      return { outcome: "already_persisted", proposalId: proposal.id } as const;
    }
    await repositories.proposals.create(context, proposal);
    const event: AuditEvent = {
      id: dependencies.createAuditEventId(),
      tenantId: context.tenantId,
      actorType: context.actor.type,
      ...(context.actor.id ? { actorId: context.actor.id } : {}),
      eventType: "business_cycle.proposal_draft_persisted",
      entityType: "business_proposal",
      entityId: proposal.id,
      occurredAt: context.now,
      safeSummary: "Evidence-backed business proposal draft persisted; no approval or execution was granted.",
      correlationId: context.correlationId,
    };
    await repositories.audit.append(context, event);
    return { outcome: "persisted", proposalId: proposal.id } as const;
  });
}
