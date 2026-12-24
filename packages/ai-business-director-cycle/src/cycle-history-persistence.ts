import type { TenantContext, TenantUnitOfWork } from "../../ai-business-director-core/src/ports";
import type { AuditEvent } from "../../ai-business-director-core/src/contracts";
import type { BusinessCycleReport } from "./cycle-orchestrator";

export interface PersistBusinessCycleHistoryDependencies {
  unitOfWork: TenantUnitOfWork;
  createId(): string;
}
export interface PersistBusinessCycleHistoryResult {
  runId: string;
  eventCount: number;
  outcome: "persisted";
}
function safeSummary(value: string): string {
  return value
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(access_token|refresh_token|token|client_secret|api[_-]?key|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 500);
}

function sanitizeSnapshot(value: unknown, depth = 0): unknown {
  if (depth > 30) return "[DEPTH_LIMIT]";
  if (typeof value === "string") return value
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(access_token|refresh_token|token|client_secret|api[_-]?key|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
  if (Array.isArray(value)) return value.slice(0, 1000).map(item => sanitizeSnapshot(item, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).slice(0, 1000)
      .map(([key, item]) => [key, sanitizeSnapshot(item, depth + 1)]),
  );
  return value;
}

function uuidV4(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Persists the immutable cycle snapshot and its ordered decision/simulation timeline.
 * The proposal must already be persisted separately. This adapter never approves,
 * dispatches, or converts a simulation into a real-world result.
 */
export async function persistBusinessCycleHistory(
  report: BusinessCycleReport,
  context: TenantContext,
  dependencies: PersistBusinessCycleHistoryDependencies,
): Promise<PersistBusinessCycleHistoryResult> {
  if (report.tenantId !== context.tenantId) throw new Error("Cross-tenant cycle history rejected.");
  const runId = dependencies.createId();
  if (!uuidV4(runId)) throw new Error("Cycle history ID generator must return UUIDv4.");
  if (!Number.isFinite(Date.parse(report.generatedAt))) throw new Error("Cycle generation timestamp is invalid.");
  const completedAt = report.auditTrail.at(-1)?.occurredAt ?? report.generatedAt;
  if (!Number.isFinite(Date.parse(completedAt)) || Date.parse(completedAt) < Date.parse(report.generatedAt)) throw new Error("Cycle completion timestamp is invalid.");
  const safeReport = sanitizeSnapshot(report) as BusinessCycleReport;
  return dependencies.unitOfWork.run(context, async repositories => {
    if (report.proposalDraft) {
      const proposal = await repositories.proposals.get(context, report.proposalDraft.id);
      if (!proposal) throw new Error("Persist the draft proposal before persisting its cycle history.");
      if (proposal.tenantId !== context.tenantId || proposal.status !== "draft") throw new Error("Cycle history proposal must be a tenant-owned draft.");
    }
    await repositories.cycleRuns.create(context, {
      id: runId,
      tenantId: context.tenantId,
      state: report.state,
      generatedAt: report.generatedAt,
      completedAt,
      ...(report.proposalDraft ? { proposalId: report.proposalDraft.id } : {}),
      ...(report.selectedCandidateId ? { selectedCandidateId: report.selectedCandidateId } : {}),
      report: safeReport as unknown as Record<string, unknown>,
    });
    for (let index = 0; index < report.auditTrail.length; index += 1) {
      const item = report.auditTrail[index];
      const id = dependencies.createId();
      if (!uuidV4(id)) throw new Error("Cycle event ID generator must return UUIDv4.");
      await repositories.cycleRuns.appendEvent(context, {
        id,
        tenantId: context.tenantId,
        runId,
        sequence: index + 1,
        event: item.event,
        entityId: item.entityId,
        summary: safeSummary(item.summary),
        occurredAt: item.occurredAt,
      });
    }
    return { runId, eventCount: report.auditTrail.length, outcome: "persisted" as const };
  });
}


export interface PersistBusinessCycleResultDependencies extends PersistBusinessCycleHistoryDependencies {
  createAuditEventId(): string;
}
export interface PersistBusinessCycleResult {
  runId: string;
  eventCount: number;
  proposalOutcome: "none" | "persisted" | "already_persisted";
  outcome: "persisted";
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return "{" + Object.keys(record).sort().map(key => JSON.stringify(key) + ":" + canonical(record[key])).join(",") + "}";
  }
  return JSON.stringify(value) ?? "undefined";
}

/**
 * Atomically persists the cycle's draft proposal, its audit event, the immutable
 * cycle snapshot and its ordered timeline in one tenant transaction.
 */
export async function persistBusinessCycleResult(
  report: BusinessCycleReport,
  context: TenantContext,
  dependencies: PersistBusinessCycleResultDependencies,
): Promise<PersistBusinessCycleResult> {
  if (report.tenantId !== context.tenantId) throw new Error("Cross-tenant cycle result rejected.");
  const runId = dependencies.createId();
  if (!uuidV4(runId)) throw new Error("Cycle history ID generator must return UUIDv4.");
  if (!Number.isFinite(Date.parse(report.generatedAt))) throw new Error("Cycle generation timestamp is invalid.");
  const completedAt = report.auditTrail.at(-1)?.occurredAt ?? report.generatedAt;
  if (!Number.isFinite(Date.parse(completedAt)) || Date.parse(completedAt) < Date.parse(report.generatedAt)) throw new Error("Cycle completion timestamp is invalid.");
  const safeReport = sanitizeSnapshot(report) as BusinessCycleReport;

  return dependencies.unitOfWork.run(context, async repositories => {
    let proposalOutcome: PersistBusinessCycleResult["proposalOutcome"] = "none";
    const proposal = report.proposalDraft;
    if (proposal) {
      if (proposal.tenantId !== context.tenantId) throw new Error("Cross-tenant cycle proposal rejected.");
      if (proposal.status !== "draft") throw new Error("Only draft proposals can be persisted by a business cycle.");
      const existing = await repositories.proposals.get(context, proposal.id);
      if (existing) {
        if (canonical(existing) !== canonical(proposal)) throw new Error("Proposal ID conflict: an existing record does not match this draft.");
        proposalOutcome = "already_persisted";
      } else {
        await repositories.proposals.create(context, proposal);
        const auditEvent: AuditEvent = {
          id: dependencies.createAuditEventId(),
          tenantId: context.tenantId,
          actorType: context.actor.type,
          ...(context.actor.id ? { actorId: context.actor.id } : {}),
          eventType: "business_cycle.proposal_draft_persisted",
          entityType: "business_proposal",
          entityId: proposal.id,
          occurredAt: context.now,
          safeSummary: "Evidence-backed business proposal draft persisted with its cycle; no approval or execution was granted.",
          correlationId: context.correlationId,
        };
        await repositories.audit.append(context, auditEvent);
        proposalOutcome = "persisted";
      }
    }

    await repositories.cycleRuns.create(context, {
      id: runId,
      tenantId: context.tenantId,
      state: report.state,
      generatedAt: report.generatedAt,
      completedAt,
      ...(proposal ? { proposalId: proposal.id } : {}),
      ...(report.selectedCandidateId ? { selectedCandidateId: report.selectedCandidateId } : {}),
      report: safeReport as unknown as Record<string, unknown>,
    });
    for (let index = 0; index < report.auditTrail.length; index += 1) {
      const item = report.auditTrail[index];
      const id = dependencies.createId();
      if (!uuidV4(id)) throw new Error("Cycle event ID generator must return UUIDv4.");
      await repositories.cycleRuns.appendEvent(context, {
        id,
        tenantId: context.tenantId,
        runId,
        sequence: index + 1,
        event: item.event,
        entityId: item.entityId,
        summary: safeSummary(item.summary),
        occurredAt: item.occurredAt,
      });
    }
    return { runId, eventCount: report.auditTrail.length, proposalOutcome, outcome: "persisted" };
  });
}
