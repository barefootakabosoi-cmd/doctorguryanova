/**
 * Hexagonal architecture ports for the portable AI Business Director core.
 * Implementations belong to infrastructure adapters (PostgreSQL, Redis, providers,
 * Next.js/Vercel hosts), never in this package.
 */
import type {
  ActionExecution,
  AuditEvent,
  BusinessAction,
  BusinessProposal,
  IntegrationInstance,
  PermissionPolicy,
  TenantId,
} from "./contracts";

export interface TenantActor {
  type: "owner" | "member" | "ai" | "system";
  id?: string;
}

export interface TenantContext {
  /** Set only after trusted server-side authentication and membership validation. */
  tenantId: TenantId;
  actor: TenantActor;
  correlationId: string;
  now: string;
}

export interface BusinessProfileRecord {
  tenantId: TenantId;
  industry: string;
  businessModel?: string;
  currency: string;
  timezone: string;
  profile: Record<string, unknown>;
  goals: unknown[];
  constraints: unknown[];
  version: number;
}

export interface BusinessProfileRepository {
  get(ctx: TenantContext): Promise<BusinessProfileRecord | null>;
}

export interface IntegrationRepository {
  get(ctx: TenantContext, integrationId: string): Promise<IntegrationInstance | null>;
  list(ctx: TenantContext): Promise<IntegrationInstance[]>;
}

export interface PermissionPolicyRepository {
  listActive(ctx: TenantContext, integrationId: string, capability: string): Promise<PermissionPolicy[]>;
}

export interface BudgetReservationRequest {
  policyId: string;
  budgetId: string;
  actionId: string;
  actionFingerprint: string;
  idempotencyKey: string;
  amountMinor: number;
  currency: string;
}

export type BudgetReservationResult =
  | { outcome: "reserved"; reservationId: string }
  | { outcome: "already_reserved"; reservationId: string }
  | { outcome: "denied"; reason: "budget_exceeded" | "currency_mismatch" | "budget_inactive" | "idempotency_conflict" };

export interface BudgetReservationRepository {
  /** Must lock/check the budget and insert reservation + ledger entry atomically. */
  reserve(ctx: TenantContext, request: BudgetReservationRequest): Promise<BudgetReservationResult>;
  /** Must be idempotent and append a ledger event in the same transaction. */
  settle(ctx: TenantContext, reservationId: string, actualAmountMinor: number): Promise<void>;
  /** Must be idempotent and append a ledger event in the same transaction. */
  release(ctx: TenantContext, reservationId: string, reason: string): Promise<void>;
}

/** Must validate approved decision, tenant, action fingerprint, scope and expiry server-side. */
export interface OwnerApprovalRepository {
  isApprovedForAction(ctx: TenantContext, action: BusinessAction): Promise<boolean>;
}

export interface ProposalRepository {
  create(ctx: TenantContext, proposal: BusinessProposal): Promise<void>;
  get(ctx: TenantContext, proposalId: string): Promise<BusinessProposal | null>;
}

export interface ActionRepository {
  create(ctx: TenantContext, action: BusinessAction): Promise<void>;
  get(ctx: TenantContext, actionId: string): Promise<BusinessAction | null>;
  /** Compare-and-set transition; implementations must reject illegal state changes. */
  transition(ctx: TenantContext, actionId: string, expected: string[], next: string): Promise<boolean>;
}

export interface ExecutionRepository {
  create(ctx: TenantContext, execution: ActionExecution): Promise<void>;
  getByAction(ctx: TenantContext, actionId: string): Promise<ActionExecution[]>;
  transition(ctx: TenantContext, executionId: string, expected: string[], next: string, patch?: Partial<ActionExecution>): Promise<boolean>;
}

export interface AuditRepository {
  append(ctx: TenantContext, event: AuditEvent): Promise<void>;
}

/** Tenant-wide emergency stop; false must block every mutating dispatcher path. */
export interface ExecutionControlRepository {
  isExecutionEnabled(ctx: TenantContext): Promise<boolean>;
}

export interface ForecastRecord {
  id: string;
  tenantId: TenantId;
  metricKey: string;
  unit: string;
  predictedValue: number;
  lowerBound?: number;
  upperBound?: number;
  confidence: number;
  issuedAt: string;
  horizonEndsAt: string;
  evidenceReferences: string[];
  assumptions: string[];
}

export interface ForecastObservation {
  tenantId: TenantId;
  forecastId: string;
  metricKey: string;
  unit: string;
  actualValue: number;
  observedAt: string;
  sourceReference: string;
}

export interface ForecastRepository {
  create(ctx: TenantContext, forecast: ForecastRecord): Promise<void>;
  recordObservation(ctx: TenantContext, observation: ForecastObservation): Promise<void>;
  loadEvaluationInputs(ctx: TenantContext, evaluatedAt: string): Promise<{
    forecasts: ForecastRecord[];
    observations: ForecastObservation[];
    excludedLegacyForecasts: number;
  }>;
}

export interface OpportunityRecord {
  id: string;
  tenantId: TenantId;
  category: string;
  title: string;
  description: string;
  detectedAt: string;
  reviewBy?: string;
  status: string;
  assessment: {
    impact: number;
    urgency: number;
    confidence: number;
    effort: number;
    reversibility: "easy" | "moderate" | "difficult" | "unknown";
  };
  affectedMetricKeys: string[];
  evidence: Array<{ source: string; observedAt: string; summary: string; reference?: string }>;
  assumptions: string[];
  risks: string[];
  suggestedNextStep: string;
}

export interface OpportunityRepository {
  create(ctx: TenantContext, opportunity: OpportunityRecord): Promise<void>;
  get(ctx: TenantContext, id: string): Promise<OpportunityRecord | null>;
  list(ctx: TenantContext, statuses?: string[], limit?: number): Promise<OpportunityRecord[]>;
  transition(ctx: TenantContext, id: string, expected: string[], next: string): Promise<boolean>;
}


export interface BusinessCycleRunRecord {
  id: string;
  tenantId: TenantId;
  state: "no_opportunities" | "no_viable_strategy" | "awaiting_owner_approval" | "blocked" | "simulated" | "simulation_verification_failed";
  generatedAt: string;
  completedAt: string;
  proposalId?: string;
  selectedCandidateId?: string;
  report: Record<string, unknown>;
}
export interface BusinessCycleRunEvent {
  id: string;
  tenantId: TenantId;
  runId: string;
  sequence: number;
  event: string;
  entityId: string;
  summary: string;
  occurredAt: string;
}
export interface BusinessCycleRunRepository {
  create(ctx: TenantContext, run: BusinessCycleRunRecord): Promise<void>;
  get(ctx: TenantContext, runId: string): Promise<BusinessCycleRunRecord | null>;
  list(ctx: TenantContext, limit?: number): Promise<BusinessCycleRunRecord[]>;
  appendEvent(ctx: TenantContext, event: BusinessCycleRunEvent): Promise<void>;
  listEvents(ctx: TenantContext, runId: string): Promise<BusinessCycleRunEvent[]>;
}

export interface TenantUnitOfWork {
  /** Executes callback in a DB transaction with tenant context applied transaction-locally. */
  run<T>(ctx: TenantContext, callback: (repositories: TenantRepositories) => Promise<T>): Promise<T>;
}

export interface TenantRepositories {
  profiles: BusinessProfileRepository;
  integrations: IntegrationRepository;
  policies: PermissionPolicyRepository;
  approvals: OwnerApprovalRepository;
  budgets: BudgetReservationRepository;
  proposals: ProposalRepository;
  opportunities: OpportunityRepository;
  forecasts: ForecastRepository;
  cycleRuns: BusinessCycleRunRepository;
  actions: ActionRepository;
  executions: ExecutionRepository;
  audit: AuditRepository;
  executionControl: ExecutionControlRepository;
}

export interface AdapterExecutionRequest {
  tenantId: TenantId;
  action: BusinessAction;
  idempotencyKey: string;
}

export interface AdapterExecutionResult {
  providerRequestId?: string;
  resultReference?: string;
  safeSummary: string;
  /** Optional provider-confirmed actual charge; omit when spend is not yet measurable. */
  actualCost?: import("./contracts").Money;
}

export type AdapterSideEffectState = "not_applied" | "unknown";

export class AdapterExecutionError extends Error {
  constructor(
    message: string,
    readonly safeCode: string,
    readonly sideEffect: AdapterSideEffectState,
  ) {
    super(message);
    this.name = "AdapterExecutionError";
  }
}

export interface AdapterVerificationResult {
  verified: boolean;
  reason?: string;
}

export interface IntegrationAdapter {
  readonly provider: string;
  readonly capabilities: ReadonlyArray<string>;
  healthCheck(tenantId: TenantId, integrationId: string): Promise<"healthy" | "degraded" | "unavailable">;
  execute(request: AdapterExecutionRequest): Promise<AdapterExecutionResult>;
  verify(request: AdapterExecutionRequest, result: AdapterExecutionResult): Promise<AdapterVerificationResult>;
}

export interface IntegrationAdapterRegistry {
  get(provider: string): IntegrationAdapter | undefined;
}

export interface DomainPack {
  readonly id: string;
  readonly version: string;
  readonly industries: ReadonlyArray<string>;
  readonly capabilities: ReadonlyArray<string>;
  validateBusinessProfile(profile: BusinessProfileRecord): { valid: boolean; issues: string[] };
}
