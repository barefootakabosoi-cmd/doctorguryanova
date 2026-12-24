import type {
  ActionExecution,
  AuditEvent,
  BusinessAction,
  BusinessProposal,
  CurrencyCode,
  IntegrationCapability,
  IntegrationInstance,
  Money,
  PermissionPolicy,
  ProposalId,
  TenantId,
} from "../../ai-business-director-core/src/contracts";
import type {
  BusinessProfileRecord,
  BusinessCycleRunRepository,
  TenantContext,
  TenantRepositories,
} from "../../ai-business-director-core/src/ports";
import { PostgresBudgetReservationRepository } from "./budget-reservations";
import { PostgresIntegrationLifecycleStore } from "./integration-lifecycle";
import { PostgresOpportunityRepository } from "./opportunities";
import { PostgresForecastRepository } from "./forecasts";
import { PostgresForecastLearningService } from "./forecast-learning";
import { PostgresBusinessCycleRunRepository } from "./cycle-runs";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;

function asDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  throw new Error("Database returned an invalid timestamp.");
}

function asJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return JSON.parse(value) as T;
  return value as T;
}

function asMoney(amount: unknown, currency: unknown): Money | undefined {
  if (amount === null || amount === undefined || currency === null || currency === undefined) return undefined;
  const amountMinor = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || typeof currency !== "string" || currency.length !== 3) {
    throw new Error("Database returned invalid monetary data.");
  }
  return { amountMinor, currency: currency as CurrencyCode };
}

function requiredString(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Database returned invalid ${field}.`);
  return value;
}

function mapIntegration(row: Row): IntegrationInstance {
  const capabilities = asJson<IntegrationCapability[]>(row.capabilities, []);
  return {
    id: requiredString(row.id, "integration ID") as IntegrationInstance["id"],
    tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
    provider: requiredString(row.provider, "provider"),
    displayName: requiredString(row.display_name, "integration display name"),
    status: requiredString(row.status, "integration status") as IntegrationInstance["status"],
    capabilities,
    connectedAt: asDate(row.connected_at ?? row.created_at),
    ...(row.last_verified_at ? { lastVerifiedAt: asDate(row.last_verified_at) } : {}),
  };
}

function mapPolicy(row: Row): PermissionPolicy {
  const currency = row.currency;
  return {
    id: requiredString(row.id, "policy ID"),
    tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
    ...(row.integration_id ? { integrationId: String(row.integration_id) as PermissionPolicy["integrationId"] } : {}),
    capability: requiredString(row.capability, "policy capability"),
    resourcePattern: requiredString(row.resource_pattern, "resource pattern"),
    enabled: Boolean(row.enabled),
    approvalMode: requiredString(row.approval_mode, "approval mode") as PermissionPolicy["approvalMode"],
    ...(asMoney(row.max_amount_minor, currency) ? { maxAmount: asMoney(row.max_amount_minor, currency) } : {}),
    ...(asMoney(row.approval_threshold_minor, currency) ? { approvalThreshold: asMoney(row.approval_threshold_minor, currency) } : {}),
    ...(row.budget_id ? { budgetId: String(row.budget_id) } : {}),
    ...(asMoney(row.budget_limit_minor, currency) ? { budgetLimit: asMoney(row.budget_limit_minor, currency) } : {}),
    validFrom: asDate(row.valid_from),
    ...(row.valid_until ? { validUntil: asDate(row.valid_until) } : {}),
    createdBy: requiredString(row.created_by, "policy creator") as PermissionPolicy["createdBy"],
    createdAt: asDate(row.created_at),
    ...(row.revoked_at ? { revokedAt: asDate(row.revoked_at) } : {}),
  };
}

function mapAction(row: Row): BusinessAction {
  const estimatedCost = asMoney(row.estimated_amount_minor, row.currency);
  return {
    id: requiredString(row.id, "action ID") as BusinessAction["id"],
    tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
    integrationId: requiredString(row.integration_id, "integration ID") as BusinessAction["integrationId"],
    capability: requiredString(row.capability, "action capability"),
    resourceId: requiredString(row.resource_id, "action resource"),
    operation: requiredString(row.operation, "action operation"),
    parameters: asJson<Record<string, unknown>>(row.parameters, {}),
    ...(estimatedCost ? { estimatedCost } : {}),
    idempotencyKey: requiredString(row.idempotency_key, "idempotency key"),
    fingerprint: requiredString(row.action_fingerprint, "action fingerprint"),
    requestedBy: requiredString(row.requested_by, "action requester") as BusinessAction["requestedBy"],
    ...(row.proposal_id ? { proposalId: String(row.proposal_id) as ProposalId } : {}),
    createdAt: asDate(row.created_at),
  };
}

function mapExecution(row: Row): ActionExecution {
  return {
    id: requiredString(row.id, "execution ID") as ActionExecution["id"],
    tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
    actionId: requiredString(row.action_id, "action ID") as BusinessAction["id"],
    status: requiredString(row.status, "execution status") as ActionExecution["status"],
    attempt: Number(row.attempt),
    ...(row.started_at ? { startedAt: asDate(row.started_at) } : {}),
    ...(row.finished_at ? { finishedAt: asDate(row.finished_at) } : {}),
    ...(row.provider_request_id ? { providerRequestId: String(row.provider_request_id) } : {}),
    ...(row.result_reference ? { resultReference: String(row.result_reference) } : {}),
    ...(row.safe_error_code ? { errorCode: String(row.safe_error_code) } : {}),
  };
}

function mapProposal(row: Row): BusinessProposal {
  return {
    id: requiredString(row.id, "proposal ID") as ProposalId,
    tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
    title: requiredString(row.title, "proposal title"),
    problem: requiredString(row.problem, "proposal problem"),
    evidence: asJson(row.evidence, []),
    recommendation: requiredString(row.recommendation, "proposal recommendation"),
    scenarios: asJson(row.scenarios, []),
    requiredCapabilities: asJson(row.required_capabilities, []),
    successMetrics: asJson(row.success_metrics, []),
    stopConditions: asJson(row.stop_conditions, []),
    status: requiredString(row.status, "proposal status") as BusinessProposal["status"],
    createdAt: asDate(row.created_at),
  };
}

/**
 * Concrete tenant repositories bound to one connection inside a transaction
 * with RLS context set. Do not construct this class for an unscoped connection.
 */
export class PostgresTenantRepositories implements TenantRepositories {
  readonly budgets: PostgresBudgetReservationRepository;
  readonly integrationLifecycle: PostgresIntegrationLifecycleStore;
  readonly opportunities: PostgresOpportunityRepository;
  readonly forecasts: PostgresForecastRepository;
  readonly forecastLearning: PostgresForecastLearningService;
  readonly cycleRuns: BusinessCycleRunRepository;

  constructor(private readonly connection: SqlConnection) {
    this.budgets = new PostgresBudgetReservationRepository(connection);
    this.integrationLifecycle = new PostgresIntegrationLifecycleStore(connection);
    this.opportunities = new PostgresOpportunityRepository(connection);
    this.forecasts = new PostgresForecastRepository(connection);
    this.forecastLearning = new PostgresForecastLearningService(this.forecasts);
    this.cycleRuns = new PostgresBusinessCycleRunRepository(connection);
  }

  readonly profiles = {
    get: async (ctx: TenantContext): Promise<BusinessProfileRecord | null> => {
      const result = await this.connection.query<Row>(
        `SELECT tenant_id, industry, business_model, profile, goals, constraints,
                currency, timezone, version
         FROM business_profiles WHERE tenant_id = $1 LIMIT 1`,
        [ctx.tenantId],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        tenantId: requiredString(row.tenant_id, "tenant ID") as TenantId,
        industry: requiredString(row.industry, "industry"),
        ...(row.business_model ? { businessModel: String(row.business_model) } : {}),
        profile: asJson(row.profile, {}),
        goals: asJson(row.goals, []),
        constraints: asJson(row.constraints, []),
        currency: requiredString(row.currency, "business currency"),
        timezone: requiredString(row.timezone, "business timezone"),
        version: Number(row.version),
      };
    },
  };

  readonly integrations = {
    get: async (ctx: TenantContext, integrationId: string): Promise<IntegrationInstance | null> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, provider, display_name, status, capabilities,
                connected_at, last_verified_at, created_at
         FROM integration_instances
         WHERE tenant_id = $1 AND id = $2 LIMIT 1
         FOR SHARE`,
        [ctx.tenantId, integrationId],
      );
      return result.rows[0] ? mapIntegration(result.rows[0]) : null;
    },
    list: async (ctx: TenantContext): Promise<IntegrationInstance[]> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, provider, display_name, status, capabilities,
                connected_at, last_verified_at, created_at
         FROM integration_instances WHERE tenant_id = $1 ORDER BY created_at DESC`,
        [ctx.tenantId],
      );
      return result.rows.map(mapIntegration);
    },
  };

  readonly policies = {
    listActive: async (ctx: TenantContext, integrationId: string, capability: string): Promise<PermissionPolicy[]> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, integration_id, capability, resource_pattern, enabled,
                approval_mode, max_amount_minor, approval_threshold_minor,
                budget_limit_minor, currency, budget_id, valid_from, valid_until,
                created_by, created_at, revoked_at
         FROM permission_policies
         WHERE tenant_id = $1 AND integration_id = $2 AND capability = $3
           AND enabled = true AND revoked_at IS NULL
           AND valid_from <= $4::timestamptz
           AND (valid_until IS NULL OR valid_until > $4::timestamptz)
         ORDER BY created_at DESC
         FOR SHARE`,
        [ctx.tenantId, integrationId, capability, ctx.now],
      );
      return result.rows.map(mapPolicy);
    },
  };

  readonly approvals = {
    isApprovedForAction: async (ctx: TenantContext, action: BusinessAction): Promise<boolean> => {
      const result = await this.connection.query<{ decision: string; valid_until: Date | string | null }>(
        `SELECT a.decision, a.valid_until
         FROM approvals a
         JOIN tenant_memberships m
           ON m.tenant_id = a.tenant_id AND m.owner_id = a.approved_by
         WHERE a.tenant_id = $1
           AND a.action_fingerprint = $2
           AND a.scope @> jsonb_build_object(
             'actionId', $3::text,
             'actionFingerprint', $2::text,
             'integrationId', $4::text,
             'capability', $5::text,
             'resourceId', $6::text
           )
           AND m.role = 'owner' AND m.status = 'active'
         ORDER BY a.decided_at DESC, a.id DESC
         LIMIT 1
         FOR SHARE OF a, m`,
        [ctx.tenantId, action.fingerprint, action.id, action.integrationId, action.capability, action.resourceId],
      );
      const latest = result.rows[0];
      return Boolean(
        latest &&
        latest.decision === "approved" &&
        (latest.valid_until === null || new Date(latest.valid_until).getTime() > Date.parse(ctx.now)),
      );
    },
  };

  readonly proposals = {
    create: async (ctx: TenantContext, proposal: BusinessProposal): Promise<void> => {
      await this.connection.query(
        `INSERT INTO proposals
          (id, tenant_id, title, problem, evidence, recommendation, scenarios,
           required_capabilities, success_metrics, stop_conditions, status, created_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12::timestamptz)`,
        [
          proposal.id, ctx.tenantId, proposal.title, proposal.problem,
          JSON.stringify(proposal.evidence), proposal.recommendation,
          JSON.stringify(proposal.scenarios), JSON.stringify(proposal.requiredCapabilities),
          JSON.stringify(proposal.successMetrics), JSON.stringify(proposal.stopConditions),
          proposal.status, proposal.createdAt,
        ],
      );
    },
    get: async (ctx: TenantContext, proposalId: string): Promise<BusinessProposal | null> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, title, problem, evidence, recommendation, scenarios,
                required_capabilities, success_metrics, stop_conditions, status, created_at
         FROM proposals WHERE tenant_id = $1 AND id = $2 LIMIT 1`,
        [ctx.tenantId, proposalId],
      );
      return result.rows[0] ? mapProposal(result.rows[0]) : null;
    },
  };

  readonly actions = {
    create: async (ctx: TenantContext, action: BusinessAction): Promise<void> => {
      await this.connection.query(
        `INSERT INTO business_actions
          (id, tenant_id, integration_id, proposal_id, capability, resource_id,
           operation, parameters, estimated_amount_minor, currency, idempotency_key,
           action_fingerprint, requested_by, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,'proposed',$14::timestamptz)`,
        [
          action.id, ctx.tenantId, action.integrationId, action.proposalId ?? null,
          action.capability, action.resourceId, action.operation, JSON.stringify(action.parameters),
          action.estimatedCost?.amountMinor ?? null, action.estimatedCost?.currency ?? null,
          action.idempotencyKey, action.fingerprint, action.requestedBy, action.createdAt,
        ],
      );
    },
    get: async (ctx: TenantContext, actionId: string): Promise<BusinessAction | null> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, integration_id, proposal_id, capability, resource_id,
                operation, parameters, estimated_amount_minor, currency, idempotency_key,
                action_fingerprint, requested_by, created_at
         FROM business_actions WHERE tenant_id = $1 AND id = $2 LIMIT 1
         FOR UPDATE`,
        [ctx.tenantId, actionId],
      );
      return result.rows[0] ? mapAction(result.rows[0]) : null;
    },
    transition: async (ctx: TenantContext, actionId: string, expected: string[], next: string): Promise<boolean> => {
      const result = await this.connection.query(
        `UPDATE business_actions SET status = $4
         WHERE tenant_id = $1 AND id = $2 AND status = ANY($3::text[])
         RETURNING id`,
        [ctx.tenantId, actionId, expected, next],
      );
      return (result.rowCount ?? result.rows.length) === 1;
    },
  };

  readonly executions = {
    create: async (ctx: TenantContext, execution: ActionExecution): Promise<void> => {
      await this.connection.query(
        `INSERT INTO action_executions
          (id, tenant_id, action_id, status, attempt, provider_request_id,
           result_reference, safe_error_code, started_at, finished_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz,$10::timestamptz)`,
        [
          execution.id, ctx.tenantId, execution.actionId, execution.status, execution.attempt,
          execution.providerRequestId ?? null, execution.resultReference ?? null,
          execution.errorCode ?? null, execution.startedAt ?? null, execution.finishedAt ?? null,
        ],
      );
    },
    getByAction: async (ctx: TenantContext, actionId: string): Promise<ActionExecution[]> => {
      const result = await this.connection.query<Row>(
        `SELECT id, tenant_id, action_id, status, attempt, provider_request_id,
                result_reference, safe_error_code, started_at, finished_at
         FROM action_executions
         WHERE tenant_id = $1 AND action_id = $2
         ORDER BY created_at DESC, id DESC`,
        [ctx.tenantId, actionId],
      );
      return result.rows.map(mapExecution);
    },
    transition: async (
      ctx: TenantContext,
      executionId: string,
      expected: string[],
      next: string,
      patch?: Partial<ActionExecution>,
    ): Promise<boolean> => {
      const result = await this.connection.query(
        `UPDATE action_executions
         SET status = $4,
             provider_request_id = COALESCE($5, provider_request_id),
             result_reference = COALESCE($6, result_reference),
             safe_error_code = COALESCE($7, safe_error_code),
             started_at = COALESCE($8::timestamptz, started_at),
             finished_at = COALESCE($9::timestamptz, finished_at)
         WHERE tenant_id = $1 AND id = $2 AND status = ANY($3::text[])
         RETURNING id`,
        [
          ctx.tenantId, executionId, expected, next,
          patch?.providerRequestId ?? null, patch?.resultReference ?? null,
          patch?.errorCode ?? null, patch?.startedAt ?? null, patch?.finishedAt ?? null,
        ],
      );
      return (result.rowCount ?? result.rows.length) === 1;
    },
  };

  readonly audit = {
    append: async (ctx: TenantContext, event: AuditEvent): Promise<void> => {
      await this.connection.query(
        `INSERT INTO audit_events
          (id, tenant_id, actor_type, actor_id, event_type, entity_type,
           entity_id, safe_summary, correlation_id, occurred_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz)`,
        [
          event.id, ctx.tenantId, event.actorType, event.actorId ?? null,
          event.eventType, event.entityType, event.entityId, event.safeSummary,
          event.correlationId, event.occurredAt,
        ],
      );
    },
  };

  readonly executionControl = {
    isExecutionEnabled: async (ctx: TenantContext): Promise<boolean> => {
      const result = await this.connection.query<{ execution_enabled: boolean }>(
        `SELECT execution_enabled FROM tenant_execution_controls
         WHERE tenant_id = $1 LIMIT 1`,
        [ctx.tenantId],
      );
      return result.rows[0]?.execution_enabled === true;
    },
  };
}

export function createPostgresTenantRepositoryFactory() {
  return (connection: SqlConnection): TenantRepositories =>
    new PostgresTenantRepositories(connection);
}
