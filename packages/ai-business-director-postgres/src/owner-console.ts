import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { SqlConnection } from "./sql";
import { PostgresForecastRepository } from "./forecasts";
import { PostgresForecastLearningService } from "./forecast-learning";
import type {
  OwnerConsoleAlert,
  OwnerConsoleAuditEvent,
  OwnerConsoleBudget,
  OwnerConsoleExecution,
  OwnerConsoleInput,
  OwnerConsoleIntegration,
  OwnerConsoleProposal,
  OwnerConsoleCycleRun,
  OwnerConsoleCycleRunDetail,
  OwnerConsoleCycleEvent,
} from "../../ai-business-director-owner-console/src/overview";

type Row = Record<string, unknown>;

function str(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Database returned invalid ${field}.`);
  return value;
}
function date(value: unknown, field: string): string {
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new Error(`Database returned invalid ${field}.`);
  return parsed.toISOString();
}
function integer(value: unknown, field: string): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`Database returned invalid ${field}.`);
  return parsed;
}
function json(value: unknown): unknown {
  if (typeof value === "string") return JSON.parse(value) as unknown;
  return value;
}
function safeReportValue(value: unknown, depth = 0): unknown {
  if (depth > 30) return "[DEPTH_LIMIT]";
  if (typeof value === "string") return value
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(access_token|refresh_token|token|client_secret|api[_-]?key|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]");
  if (Array.isArray(value)) return value.slice(0, 1000).map(item => safeReportValue(item, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 1000).map(([key, item]) => [key, safeReportValue(item, depth + 1)]));
  return value;
}

/**
 * Read-only Owner Console data source. Construct it only with the transaction-bound
 * connection supplied inside PostgresTenantUnitOfWork.run(). The tenant predicate
 * is explicit in every query in addition to PostgreSQL RLS.
 *
 * Opportunity impact is shown as an impact indicator, not as a ranked priority:
 * owner-configured priority weights are required for an actual priority score.
 */
export class PostgresOwnerConsoleReader {
  constructor(private readonly connection: SqlConnection) {}

  async read(context: TenantContext): Promise<OwnerConsoleInput> {
    const tenantId = context.tenantId;
    const forecastLearningService = new PostgresForecastLearningService(new PostgresForecastRepository(this.connection));

    const [proposalRows, executionRows, integrationRows, budgetRows, auditRows, cycleRunRows, opportunityRows, forecastLearning] = await Promise.all([
      this.connection.query<Row>(
        `SELECT id, tenant_id, title, status, created_at, scenarios
         FROM proposals WHERE tenant_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT e.id, e.tenant_id, e.status, e.created_at, e.finished_at, e.safe_error_code
         FROM action_executions e
         WHERE e.tenant_id = $1
         ORDER BY e.created_at DESC, e.id DESC LIMIT 50`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT id, tenant_id, provider, status, last_verified_at
         FROM integration_instances WHERE tenant_id = $1
         ORDER BY provider, created_at DESC`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT b.id, b.tenant_id, b.currency, b.limit_minor, b.spent_minor,
                COALESCE((
                  SELECT SUM(r.amount_minor)
                  FROM budget_reservations r
                  WHERE r.tenant_id = b.tenant_id
                    AND r.budget_id = b.id
                    AND r.status = 'reserved'
                ), 0) AS committed_minor
         FROM budgets b
         WHERE b.tenant_id = $1 AND b.status = 'active'
           AND b.scope NOT LIKE 'model-gateway:%'
         ORDER BY b.created_at DESC`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT id, tenant_id, actor_type, event_type, entity_type, entity_id,
                occurred_at, safe_summary
         FROM audit_events WHERE tenant_id = $1
         ORDER BY occurred_at DESC, id DESC LIMIT 30`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT id, tenant_id, state, generated_at, completed_at, proposal_id,
                selected_candidate_id,
                (SELECT COUNT(*) FROM business_cycle_run_events e
                 WHERE e.tenant_id = r.tenant_id AND e.run_id = r.id) AS event_count
         FROM business_cycle_runs r
         WHERE tenant_id = $1
         ORDER BY generated_at DESC, id DESC LIMIT 20`,
        [tenantId],
      ),
      this.connection.query<Row>(
        `SELECT id, tenant_id, title, detected_at, status, assessment
         FROM business_opportunities WHERE tenant_id = $1
           AND status IN ('observed','validated','proposed')
         ORDER BY detected_at DESC, id DESC LIMIT 100`,
        [tenantId],
      ),
      forecastLearningService.evaluate(context),
    ]);

    const proposals: OwnerConsoleProposal[] = proposalRows.rows.map(row => {
      const scenarios = json(row.scenarios);
      let estimate: { amountMinor: number; currency: string } | undefined;
      if (Array.isArray(scenarios) && scenarios.length === 1) {
        const first = scenarios[0] as { estimatedCost?: { amountMinor?: unknown; currency?: unknown } };
        const cost = first?.estimatedCost;
        if (cost && typeof cost.currency === "string" && cost.currency.length === 3) {
          estimate = { amountMinor: integer(cost.amountMinor, "proposal estimate"), currency: cost.currency };
        }
      }
      return {
        tenantId: str(row.tenant_id, "proposal tenant"),
        id: str(row.id, "proposal ID"),
        title: str(row.title, "proposal title"),
        status: str(row.status, "proposal status") as OwnerConsoleProposal["status"],
        createdAt: date(row.created_at, "proposal created_at"),
        ...(estimate ? { estimatedCostMinor: estimate.amountMinor, currency: estimate.currency } : {}),
      };
    });

    const executions: OwnerConsoleExecution[] = executionRows.rows.map(row => {
      const status = str(row.status, "execution status") as OwnerConsoleExecution["status"];
      const safeCode = typeof row.safe_error_code === "string" ? row.safe_error_code : undefined;
      return {
        tenantId: str(row.tenant_id, "execution tenant"),
        id: str(row.id, "execution ID"),
        status,
        createdAt: date(row.created_at, "execution created_at"),
        ...(row.finished_at ? { finishedAt: date(row.finished_at, "execution finished_at") } : {}),
        safeSummary: safeCode ? `Execution status: ${status}; safe error code: ${safeCode.slice(0, 80)}` : `Execution status: ${status}`,
      };
    });

    const integrations: OwnerConsoleIntegration[] = integrationRows.rows.map(row => ({
      tenantId: str(row.tenant_id, "integration tenant"),
      id: str(row.id, "integration ID"),
      provider: str(row.provider, "integration provider"),
      status: str(row.status, "integration status") as OwnerConsoleIntegration["status"],
      ...(row.last_verified_at ? { lastVerifiedAt: date(row.last_verified_at, "integration last_verified_at") } : {}),
    }));

    const budgets: OwnerConsoleBudget[] = budgetRows.rows.map(row => ({
      tenantId: str(row.tenant_id, "budget tenant"),
      id: str(row.id, "budget ID"),
      currency: str(row.currency, "budget currency").trim(),
      limitMinor: integer(row.limit_minor, "budget limit"),
      committedMinor: integer(row.committed_minor, "budget committed amount"),
      spentMinor: integer(row.spent_minor, "budget spent amount"),
    }));

    const auditEvents: OwnerConsoleAuditEvent[] = auditRows.rows.map(row => ({
      tenantId: str(row.tenant_id, "audit tenant"),
      id: str(row.id, "audit event ID"),
      actorType: str(row.actor_type, "audit actor type") as OwnerConsoleAuditEvent["actorType"],
      eventType: str(row.event_type, "audit event type"),
      entityType: str(row.entity_type, "audit entity type"),
      entityId: str(row.entity_id, "audit entity ID"),
      occurredAt: date(row.occurred_at, "audit occurred_at"),
      safeSummary: str(row.safe_summary, "audit safe summary"),
    }));

    const opportunities = opportunityRows.rows.map(row => {
      const assessment = json(row.assessment) as { impact?: unknown; confidence?: unknown };
      const impact = Number(assessment?.impact);
      const confidence = Number(assessment?.confidence);
      if (!Number.isFinite(impact) || impact < 0 || impact > 100 || !Number.isFinite(confidence) || confidence < 0 || confidence > 100) {
        throw new Error("Database returned invalid opportunity assessment.");
      }
      const persistedStatus = str(row.status, "opportunity status");
      return {
        tenantId: str(row.tenant_id, "opportunity tenant"),
        id: str(row.id, "opportunity ID"),
        title: str(row.title, "opportunity title"),
        impact: impact / 100,
        status: persistedStatus === "proposed" ? "in_progress" as const : "open" as const,
        confidence: confidence / 100,
        detectedAt: date(row.detected_at, "opportunity detected_at"),
      };
    });

    const cycleRuns: OwnerConsoleCycleRun[] = cycleRunRows.rows.map(row => ({
      tenantId: str(row.tenant_id, "cycle run tenant"),
      id: str(row.id, "cycle run ID"),
      state: str(row.state, "cycle run state") as OwnerConsoleCycleRun["state"],
      generatedAt: date(row.generated_at, "cycle generated_at"),
      completedAt: date(row.completed_at, "cycle completed_at"),
      ...(row.proposal_id ? { proposalId: str(row.proposal_id, "cycle proposal ID") } : {}),
      ...(row.selected_candidate_id ? { selectedCandidateId: str(row.selected_candidate_id, "selected candidate ID") } : {}),
      eventCount: integer(row.event_count, "cycle event count"),
    }));

    const alerts: OwnerConsoleAlert[] = [
      ...integrations.filter(item => item.status !== "connected").map(item => ({
        tenantId, id: `integration:${item.id}`, severity: item.status === "reauthorization_required" ? "critical" as const : "warning" as const,
        title: `Integration requires attention: ${item.provider}`, createdAt: context.now, resolved: false,
      })),
      ...executions.filter(item => item.status === "failed" || item.status === "verification_failed").map(item => ({
        tenantId, id: `execution:${item.id}`, severity: "critical" as const,
        title: `Execution needs review: ${item.status}`, createdAt: item.finishedAt ?? item.createdAt, resolved: false,
      })),
    ];

    return {
      tenantId,
      generatedAt: date(context.now, "context.now"),
      opportunities,
      proposals,
      executions,
      integrations,
      budgets,
      alerts,
      auditEvents,
      cycleRuns,
      forecastLearning: {
        tenantId,
        evaluatedCount: forecastLearning.evaluatedCount,
        meanAbsoluteError: forecastLearning.meanAbsoluteError,
        meanAbsolutePercentageError: forecastLearning.meanAbsolutePercentageError,
        intervalCoverage: forecastLearning.intervalCoverage,
        excludedLegacyForecasts: forecastLearning.excludedLegacyForecasts,
        limitations: forecastLearning.limitations,
      },
    };
  }

  /** Loads one tenant-owned immutable cycle snapshot and its ordered timeline. */
  async readCycleRun(context: TenantContext, runId: string): Promise<OwnerConsoleCycleRunDetail | null> {
    const runResult = await this.connection.query<Row>(
      `SELECT id, tenant_id, state, generated_at, completed_at, proposal_id,
              selected_candidate_id, report,
              (SELECT COUNT(*) FROM business_cycle_run_events e
               WHERE e.tenant_id = r.tenant_id AND e.run_id = r.id) AS event_count
       FROM business_cycle_runs r
       WHERE r.tenant_id = $1 AND r.id = $2 LIMIT 1`,
      [context.tenantId, runId],
    );
    const row = runResult.rows[0];
    if (!row) return null;
    const eventResult = await this.connection.query<Row>(
      `SELECT id, tenant_id, run_id, sequence, event, entity_id, safe_summary, occurred_at
       FROM business_cycle_run_events
       WHERE tenant_id = $1 AND run_id = $2
       ORDER BY sequence ASC`,
      [context.tenantId, runId],
    );
    const events: OwnerConsoleCycleEvent[] = eventResult.rows.map(event => ({
      tenantId: str(event.tenant_id, "cycle event tenant"),
      id: str(event.id, "cycle event ID"),
      runId: str(event.run_id, "cycle event run ID"),
      sequence: integer(event.sequence, "cycle event sequence"),
      event: str(event.event, "cycle event type"),
      entityId: str(event.entity_id, "cycle event entity ID"),
      summary: str(event.safe_summary, "cycle event summary").replace(/[\x00-\x1f\x7f]/g, " "),
      occurredAt: date(event.occurred_at, "cycle event timestamp"),
    }));
    return {
      tenantId: str(row.tenant_id, "cycle run tenant"),
      id: str(row.id, "cycle run ID"),
      state: str(row.state, "cycle run state") as OwnerConsoleCycleRunDetail["state"],
      generatedAt: date(row.generated_at, "cycle generated_at"),
      completedAt: date(row.completed_at, "cycle completed_at"),
      ...(row.proposal_id ? { proposalId: str(row.proposal_id, "cycle proposal ID") } : {}),
      ...(row.selected_candidate_id ? { selectedCandidateId: str(row.selected_candidate_id, "selected candidate ID") } : {}),
      eventCount: integer(row.event_count, "cycle event count"),
      report: safeReportValue(json(row.report)) as Record<string, unknown>,
      events,
    };
  }
}
