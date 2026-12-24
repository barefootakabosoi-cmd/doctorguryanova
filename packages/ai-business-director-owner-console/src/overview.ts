/**
 * Framework-neutral Owner Console read model.
 * This package projects already-authorized tenant data; it never queries storage,
 * resolves credentials, changes permissions, or performs business actions.
 */
export type OwnerConsoleStatus = "healthy" | "attention" | "critical" | "unknown";

export interface TenantOwned {
  tenantId: string;
}

export interface OwnerConsoleOpportunity extends TenantOwned {
  id: string;
  title: string;
  impact: number;
  status: "open" | "in_progress" | "dismissed" | "resolved" | "expired";
  confidence: number;
  detectedAt: string;
}

export interface OwnerConsoleProposal extends TenantOwned {
  id: string;
  title: string;
  status: "draft" | "awaiting_approval" | "approved" | "rejected" | "active" | "completed" | "cancelled";
  createdAt: string;
  estimatedCostMinor?: number;
  currency?: string;
}

export interface OwnerConsoleExecution extends TenantOwned {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed" | "verification_failed" | "cancelled";
  createdAt: string;
  finishedAt?: string;
  safeSummary?: string;
}

export interface OwnerConsoleIntegration extends TenantOwned {
  id: string;
  provider: string;
  status: "connected" | "degraded" | "disconnected" | "reauthorization_required" | "catalog_only";
  lastVerifiedAt?: string;
}

export interface OwnerConsoleBudget extends TenantOwned {
  id: string;
  currency: string;
  limitMinor: number;
  committedMinor: number;
  spentMinor: number;
}

export interface OwnerConsoleAuditEvent extends TenantOwned {
  id: string;
  actorType: "owner" | "member" | "ai" | "system" | "integration";
  eventType: string;
  entityType: string;
  entityId: string;
  occurredAt: string;
  safeSummary: string;
}

export interface OwnerConsoleAlert extends TenantOwned {
  id: string;
  severity: "info" | "warning" | "critical";
  title: string;
  createdAt: string;
  resolved: boolean;
}

export interface OwnerConsoleCycleRun extends TenantOwned {
  id: string;
  state: "no_opportunities" | "no_viable_strategy" | "awaiting_owner_approval" | "blocked" | "simulated" | "simulation_verification_failed";
  generatedAt: string;
  completedAt: string;
  proposalId?: string;
  selectedCandidateId?: string;
  eventCount: number;
}

export interface OwnerConsoleCycleEvent extends TenantOwned {
  id: string;
  runId: string;
  sequence: number;
  event: string;
  entityId: string;
  summary: string;
  occurredAt: string;
}

export interface OwnerConsoleCycleRunDetail extends OwnerConsoleCycleRun {
  report: Record<string, unknown>;
  events: OwnerConsoleCycleEvent[];
}

export interface OwnerConsoleForecastLearning extends TenantOwned {
  evaluatedCount: number;
  meanAbsoluteError: number | null;
  meanAbsolutePercentageError: number | null;
  intervalCoverage: number | null;
  excludedLegacyForecasts: number;
  limitations: string[];
}

export interface OwnerConsoleInput {
  tenantId: string;
  generatedAt: string;
  opportunities: OwnerConsoleOpportunity[];
  proposals: OwnerConsoleProposal[];
  executions: OwnerConsoleExecution[];
  integrations: OwnerConsoleIntegration[];
  budgets: OwnerConsoleBudget[];
  alerts: OwnerConsoleAlert[];
  auditEvents?: OwnerConsoleAuditEvent[];
  forecastLearning?: OwnerConsoleForecastLearning;
  cycleRuns?: OwnerConsoleCycleRun[];
}

export interface OwnerConsoleOverview {
  tenantId: string;
  generatedAt: string;
  status: OwnerConsoleStatus;
  counts: {
    openOpportunities: number;
    proposalsAwaitingApproval: number;
    activeExecutions: number;
    failedExecutions: number;
    integrationsNeedingAttention: number;
    unresolvedAlerts: number;
  };
  opportunities: OwnerConsoleOpportunity[];
  proposalsAwaitingApproval: OwnerConsoleProposal[];
  recentExecutions: OwnerConsoleExecution[];
  integrations: OwnerConsoleIntegration[];
  budgets: Array<OwnerConsoleBudget & { remainingMinor: number; overcommitted: boolean }>;
  alerts: OwnerConsoleAlert[];
  recentAuditEvents: OwnerConsoleAuditEvent[];
  forecastLearning?: OwnerConsoleForecastLearning;
  cycleRuns: OwnerConsoleCycleRun[];
  dataQuality: {
    complete: boolean;
    warnings: string[];
  };
}

function isIsoDate(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);
}

function safeText(value: string | undefined): string | undefined {
  if (!value) return value;
  return value
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(access_token|refresh_token|token|client_secret|api[_-]?key|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 500);
}

function assertTenant<T extends TenantOwned>(tenantId: string, rows: T[], label: string): void {
  for (const row of rows) {
    if (row.tenantId !== tenantId) throw new Error(`Cross-tenant ${label} record rejected.`);
  }
}

function assertMoney(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`Invalid ${label} amount.`);
}

/** Build a safe, deterministic, mobile-friendly owner dashboard projection. */
export function buildOwnerConsoleOverview(input: OwnerConsoleInput): OwnerConsoleOverview {
  if (!input.tenantId.trim()) throw new Error("Tenant is required.");
  if (!isIsoDate(input.generatedAt)) throw new Error("generatedAt must be an ISO timestamp.");

  const collections: Array<[string, TenantOwned[]]> = [
    ["opportunity", input.opportunities],
    ["proposal", input.proposals],
    ["execution", input.executions],
    ["integration", input.integrations],
    ["budget", input.budgets],
    ["alert", input.alerts],
    ["audit event", input.auditEvents ?? []],
    ...(input.forecastLearning ? [["forecast learning", [input.forecastLearning]] as [string, TenantOwned[]]] : []),
    ["business cycle run", input.cycleRuns ?? []],
  ];
  for (const [label, rows] of collections) assertTenant(input.tenantId, rows, label);

  const warnings: string[] = [];
  if (input.forecastLearning) {
    const learning = input.forecastLearning;
    if (!Number.isSafeInteger(learning.evaluatedCount) || learning.evaluatedCount < 0 ||
        !Number.isSafeInteger(learning.excludedLegacyForecasts) || learning.excludedLegacyForecasts < 0) {
      throw new Error("Forecast learning counts must be non-negative integers.");
    }
    for (const [label, value] of [
      ["mean absolute error", learning.meanAbsoluteError],
      ["mean absolute percentage error", learning.meanAbsolutePercentageError],
      ["interval coverage", learning.intervalCoverage],
    ] as const) {
      if (value !== null && (!Number.isFinite(value) || value < 0 || (label === "interval coverage" && value > 1))) {
        throw new Error(`Invalid forecast learning ${label}.`);
      }
    }
    if (learning.evaluatedCount === 0) warnings.push("Forecast accuracy is not yet measurable: no completed forecast has an actual result.");
    if (learning.excludedLegacyForecasts > 0) warnings.push("Some legacy forecasts were excluded from accuracy evaluation.");
  }
  for (const item of input.opportunities) {
    if (!Number.isFinite(item.impact) || item.impact < 0 || item.impact > 1) throw new Error("Opportunity impact must be between 0 and 1.");
    if (!Number.isFinite(item.confidence) || item.confidence < 0 || item.confidence > 1) throw new Error("Opportunity confidence must be between 0 and 1.");
    if (!isIsoDate(item.detectedAt)) warnings.push(`Opportunity ${item.id} has an invalid detectedAt timestamp.`);
  }
  for (const budget of input.budgets) {
    assertMoney(budget.limitMinor, "budget limit");
    assertMoney(budget.committedMinor, "budget committed");
    assertMoney(budget.spentMinor, "budget spent");
    if (!budget.currency.trim()) throw new Error("Budget currency is required.");
  }
  for (const proposal of input.proposals) {
    if (proposal.estimatedCostMinor !== undefined) assertMoney(proposal.estimatedCostMinor, "proposal estimate");
  }
  for (const execution of input.executions) {
    if (!isIsoDate(execution.createdAt)) warnings.push(`Execution ${execution.id} has an invalid createdAt timestamp.`);
  }

  const openOpportunities = input.opportunities
    .filter(x => x.status === "open" || x.status === "in_progress")
    .slice()
    .sort((a, b) => b.impact - a.impact || b.detectedAt.localeCompare(a.detectedAt));
  const pending = input.proposals
    .filter(x => x.status === "awaiting_approval")
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const recentExecutions = input.executions
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 20)
    .map(x => ({ ...x, safeSummary: safeText(x.safeSummary) }));
  const integrations = input.integrations.slice().sort((a, b) => a.provider.localeCompare(b.provider));
  const budgets = input.budgets.map(b => ({
    ...b,
    remainingMinor: Math.max(0, b.limitMinor - b.committedMinor - b.spentMinor),
    overcommitted: b.committedMinor + b.spentMinor > b.limitMinor,
  }));
  const alerts = input.alerts.filter(x => !x.resolved).slice().sort((a, b) => {
    const rank = { critical: 0, warning: 1, info: 2 };
    return rank[a.severity] - rank[b.severity] || b.createdAt.localeCompare(a.createdAt);
  });

  const recentAuditEvents = (input.auditEvents ?? []).slice()
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .slice(0, 30)
    .map(event => ({ ...event, safeSummary: safeText(event.safeSummary) ?? "" }));

  const cycleRuns = (input.cycleRuns ?? []).slice()
    .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt) || b.id.localeCompare(a.id))
    .slice(0, 20);
  for (const run of cycleRuns) {
    if (!isIsoDate(run.generatedAt) || !isIsoDate(run.completedAt) || Date.parse(run.completedAt) < Date.parse(run.generatedAt)) {
      warnings.push(`Business cycle ${run.id} has invalid timestamps.`);
    }
    if (!Number.isSafeInteger(run.eventCount) || run.eventCount < 0) throw new Error("Cycle event count must be a non-negative integer.");
  }

  const failedExecutions = input.executions.filter(x => x.status === "failed" || x.status === "verification_failed").length;
  const integrationsNeedingAttention = integrations.filter(x => x.status !== "connected").length;
  const unresolvedCritical = alerts.some(x => x.severity === "critical");
  const overcommitted = budgets.some(x => x.overcommitted);
  const status: OwnerConsoleStatus =
    unresolvedCritical || overcommitted ? "critical" :
    failedExecutions > 0 || integrationsNeedingAttention > 0 || alerts.length > 0 ? "attention" :
    warnings.length > 0 ? "unknown" : "healthy";

  return {
    tenantId: input.tenantId,
    generatedAt: input.generatedAt,
    status,
    counts: {
      openOpportunities: openOpportunities.length,
      proposalsAwaitingApproval: pending.length,
      activeExecutions: input.executions.filter(x => x.status === "queued" || x.status === "running").length,
      failedExecutions,
      integrationsNeedingAttention,
      unresolvedAlerts: alerts.length,
    },
    opportunities: openOpportunities,
    proposalsAwaitingApproval: pending,
    recentExecutions,
    integrations,
    budgets,
    alerts,
    recentAuditEvents,
    ...(input.forecastLearning ? { forecastLearning: { ...input.forecastLearning, limitations: input.forecastLearning.limitations.slice() } } : {}),
    cycleRuns,
    dataQuality: { complete: warnings.length === 0, warnings },
  };
}
