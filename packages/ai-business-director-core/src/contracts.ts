/**
 * Portable, framework-agnostic contracts for AI Business Director.
 * No provider, Next.js, Vercel, or database SDK dependencies belong here.
 */

export type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type TenantId = Brand<string, "TenantId">;
export type OwnerId = Brand<string, "OwnerId">;
export type IntegrationId = Brand<string, "IntegrationId">;
export type ActionId = Brand<string, "ActionId">;
export type ProposalId = Brand<string, "ProposalId">;
export type ExecutionId = Brand<string, "ExecutionId">;
export type CurrencyCode = Brand<string, "CurrencyCode">;

export type ISODateTime = string;

export type CapabilityMode = "read" | "write" | "financial" | "publish" | "admin";

export interface IntegrationCapability {
  key: string;
  mode: CapabilityMode;
  description: string;
  requiresApproval: boolean;
  supportsIdempotency: boolean;
  supportsVerification: boolean;
  providerLimits?: {
    requestsPerMinute?: number;
    maxBatchSize?: number;
  };
}

export interface IntegrationInstance {
  id: IntegrationId;
  tenantId: TenantId;
  provider: string;
  displayName: string;
  status: "connected" | "degraded" | "disconnected" | "reauthorization_required";
  capabilities: IntegrationCapability[];
  connectedAt: ISODateTime;
  lastVerifiedAt?: ISODateTime;
}

export interface Money {
  /** Integer minor units (e.g. cents/kopecks); never use float for money. */
  amountMinor: number;
  currency: CurrencyCode;
}

export interface PermissionPolicy {
  id: string;
  tenantId: TenantId;
  integrationId?: IntegrationId;
  capability: string;
  resourcePattern: string;
  enabled: boolean;
  /** "never" means execution is permitted without per-action approval within limits. */
  approvalMode: "always" | "above_limit" | "never";
  maxAmount?: Money;
  /** Above this per-action amount, require owner approval; maxAmount remains a hard ceiling. */
  approvalThreshold?: Money;
  /** Concrete tenant budget reserved transactionally when this policy authorizes spend. */
  budgetId?: string;
  /** Maximum cumulative spend authorized by this policy for its validity window. */
  budgetLimit?: Money;
  validFrom: ISODateTime;
  validUntil?: ISODateTime;
  createdBy: OwnerId;
  createdAt: ISODateTime;
  revokedAt?: ISODateTime;
}

export interface ProposalScenario {
  name: string;
  description: string;
  estimatedCost?: Money;
  expectedRevenue?: Money;
  expectedGrossProfit?: Money;
  expectedNetImpact?: Money;
  durationDays?: number;
  confidence: number;
  assumptions: string[];
  risks: string[];
}

export interface BusinessProposal {
  id: ProposalId;
  tenantId: TenantId;
  title: string;
  problem: string;
  evidence: Array<{ source: string; observedAt: ISODateTime; summary: string }>;
  recommendation: string;
  scenarios: ProposalScenario[];
  requiredCapabilities: string[];
  successMetrics: Array<{ key: string; baseline?: number; target: number; unit: string }>;
  stopConditions: string[];
  status: "draft" | "awaiting_approval" | "approved" | "rejected" | "active" | "completed" | "cancelled";
  createdAt: ISODateTime;
}

export interface BusinessAction {
  id: ActionId;
  tenantId: TenantId;
  integrationId: IntegrationId;
  capability: string;
  resourceId: string;
  operation: string;
  parameters: Record<string, unknown>;
  estimatedCost?: Money;
  idempotencyKey: string;
  /** SHA-256 of the canonical immutable action payload, computed by trusted infrastructure. */
  fingerprint: string;
  requestedBy: "ai" | "owner" | "system";
  proposalId?: ProposalId;
  createdAt: ISODateTime;
}

export type PermissionDecision =
  | { outcome: "deny"; reason: string }
  | { outcome: "approval_required"; reason: string; policyId: string }
  | { outcome: "allow"; reason: string; policyId: string };

export interface ActionExecution {
  id: ExecutionId;
  tenantId: TenantId;
  actionId: ActionId;
  status: "queued" | "running" | "succeeded" | "failed" | "verification_failed" | "cancelled";
  attempt: number;
  startedAt?: ISODateTime;
  finishedAt?: ISODateTime;
  providerRequestId?: string;
  resultReference?: string;
  errorCode?: string;
}

export interface AuditEvent {
  id: string;
  tenantId: TenantId;
  actorType: "owner" | "member" | "ai" | "system" | "integration";
  actorId?: string;
  eventType: string;
  entityType: string;
  entityId: string;
  occurredAt: ISODateTime;
  /** Must be redacted: never include credentials, tokens, or raw sensitive payloads. */
  safeSummary: string;
  correlationId: string;
}
