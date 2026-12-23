import type { TenantId, IntegrationId } from "../../ai-business-director-core/src/contracts";
import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { ConnectorCatalogEntry } from "../../ai-business-director-discovery/src/provider-catalog";

export type IntegrationLifecycleState =
  | "catalog_only"
  | "awaiting_owner_approval"
  | "authorization_pending"
  | "connected"
  | "degraded"
  | "reauthorization_required"
  | "disconnected"
  | "unsupported";

export interface IntegrationLifecycleRecord {
  tenantId: TenantId;
  integrationId: IntegrationId;
  provider: string;
  state: IntegrationLifecycleState;
  requestedCapabilities: readonly string[];
  requestedScopes: readonly string[];
  grantedScopes: readonly string[];
  ownerApprovedAt?: string;
  authorizationStartedAt?: string;
  connectedAt?: string;
  lastSuccessfulCheckAt?: string;
  lastFailedCheckAt?: string;
  credentialExpiresAt?: string;
  lastSafeErrorCode?: string;
  version: number;
  updatedAt: string;
}

export interface ConnectionPlan {
  tenantId: TenantId;
  provider: string;
  displayName: string;
  state: "catalog_only" | "awaiting_owner_approval" | "unsupported";
  requestedCapabilities: string[];
  requestedScopes: string[];
  supportedInputs: string[];
  ownerApprovalRequired: true;
  adapterAvailable: boolean;
  officialApiRequired: boolean;
  explanation: string[];
}

export interface LifecycleAuditEvent {
  tenantId: TenantId;
  integrationId: IntegrationId;
  eventType: string;
  occurredAt: string;
  safeSummary: string;
  correlationId: string;
}

export interface IntegrationLifecycleStore {
  get(ctx: TenantContext, integrationId: IntegrationId): Promise<IntegrationLifecycleRecord | null>;
  /**
   * Must run the transition, version check, record write and audit append in one
   * tenant-scoped transaction. Implementations must reject cross-tenant rows.
   */
  transact<T>(
    ctx: TenantContext,
    integrationId: IntegrationId,
    operation: (current: IntegrationLifecycleRecord | null) => {
      next: IntegrationLifecycleRecord;
      result: T;
      audit: LifecycleAuditEvent;
    },
  ): Promise<T>;
}

export interface AdapterAvailability {
  /** Providers are listed only after a real, tested factory has been registered. */
  hasAdapter(provider: string, capability: string): boolean;
}

export type LifecycleErrorCode =
  | "not_owner"
  | "provider_unknown"
  | "capability_unknown"
  | "adapter_unavailable"
  | "record_not_found"
  | "invalid_transition"
  | "scope_mismatch"
  | "invalid_timestamp"
  | "tenant_mismatch"
  | "version_conflict";

export class IntegrationLifecycleError extends Error {
  constructor(readonly code: LifecycleErrorCode, message: string) {
    super(message);
    this.name = "IntegrationLifecycleError";
  }
}

function validUtc(value: string): boolean {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value);
}

function requireOwner(ctx: TenantContext): void {
  if (ctx.actor.type !== "owner") {
    throw new IntegrationLifecycleError("not_owner", "Only a tenant owner may approve or revoke an integration connection.");
  }
}
function requireTrustedLifecycleActor(ctx: TenantContext): void {
  if (ctx.actor.type !== "owner" && ctx.actor.type !== "system") {
    throw new IntegrationLifecycleError("not_owner", "Only the owner or trusted system may record provider authorization and health.");
  }
}
function validateSafeErrorCode(value: string | undefined): void {
  if (value !== undefined && !/^[a-z0-9_.-]{1,64}$/.test(value)) {
    throw new IntegrationLifecycleError("invalid_transition", "Provider errors must be represented by short redacted codes, not raw messages.");
  }
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

export function buildConnectionPlan(input: {
  tenantId: TenantId;
  provider: string;
  catalog: readonly ConnectorCatalogEntry[];
  requestedCapabilities: readonly string[];
  adapters: AdapterAvailability;
}): ConnectionPlan {
  if (!input.provider.trim() || !input.requestedCapabilities.length ||
      input.requestedCapabilities.some((item) => !item.trim())) {
    throw new IntegrationLifecycleError("capability_unknown", "A provider and at least one capability are required.");
  }
  const entry = input.catalog.find((item) => item.provider === input.provider);
  if (!entry) {
    return {
      tenantId: input.tenantId, provider: input.provider, displayName: input.provider,
      state: "unsupported", requestedCapabilities: unique(input.requestedCapabilities), requestedScopes: [],
      supportedInputs: [], ownerApprovalRequired: true, adapterAvailable: false, officialApiRequired: true,
      explanation: ["Provider is not present in the vetted connector catalog.", "No connection or credential request was created."],
    };
  }
  const definitions = input.requestedCapabilities.map((key) => entry.capabilities.find((item) => item.key === key));
  if (definitions.some((item) => !item)) {
    throw new IntegrationLifecycleError("capability_unknown", "The requested capability is not declared by this provider.");
  }
  const scopes = unique(definitions.flatMap((item) => [...item!.requiredScopes]));
  const inputs = unique(definitions.flatMap((item) => [...item!.inputKeys]));
  const adapterAvailable = input.requestedCapabilities.every((key) => input.adapters.hasAdapter(entry.provider, key));
  const catalogOnly = entry.lifecycle === "catalog_only" || !adapterAvailable;
  return {
    tenantId: input.tenantId,
    provider: entry.provider,
    displayName: entry.displayName,
    state: catalogOnly ? "catalog_only" : "awaiting_owner_approval",
    requestedCapabilities: unique(input.requestedCapabilities),
    requestedScopes: scopes,
    supportedInputs: inputs,
    ownerApprovalRequired: true,
    adapterAvailable: !catalogOnly,
    officialApiRequired: entry.officialApiRequired,
    explanation: catalogOnly
      ? ["The provider is catalogued, but a real adapter is not registered for every requested capability.", "No OAuth flow, credential access, external API call or connection state change is possible yet."]
      : ["A provider adapter is registered for every requested capability.", "Owner approval is required before authorization can begin.", "Only the listed least-privilege scopes may be requested."],
  };
}

export class IntegrationLifecycleManager {
  constructor(
    private readonly store: IntegrationLifecycleStore,
    private readonly catalog: readonly ConnectorCatalogEntry[],
    private readonly adapters: AdapterAvailability,
  ) {}

  async requestConnection(ctx: TenantContext, input: {
    integrationId: IntegrationId;
    provider: string;
    requestedCapabilities: readonly string[];
  }): Promise<ConnectionPlan> {
    if (!validUtc(ctx.now)) throw new IntegrationLifecycleError("invalid_timestamp", "Lifecycle timestamp must be a valid UTC ISO timestamp.");
    const plan = buildConnectionPlan({
      tenantId: ctx.tenantId, provider: input.provider, catalog: this.catalog,
      requestedCapabilities: input.requestedCapabilities, adapters: this.adapters,
    });
    if (plan.state !== "awaiting_owner_approval") return plan;
    await this.store.transact(ctx, input.integrationId, (current) => {
      if (current && current.tenantId !== ctx.tenantId) {
        throw new IntegrationLifecycleError("tenant_mismatch", "Integration lifecycle record is outside the active tenant.");
      }
      if (current && current.state !== "disconnected" && current.state !== "reauthorization_required") {
        throw new IntegrationLifecycleError("invalid_transition", "An active or pending integration request already exists.");
      }
      const next: IntegrationLifecycleRecord = {
        tenantId: ctx.tenantId, integrationId: input.integrationId, provider: plan.provider,
        state: "awaiting_owner_approval", requestedCapabilities: plan.requestedCapabilities,
        requestedScopes: plan.requestedScopes, grantedScopes: [], version: (current?.version ?? 0) + 1,
        updatedAt: ctx.now,
      };
      return { next, result: undefined, audit: {
        tenantId: ctx.tenantId, integrationId: input.integrationId, eventType: "integration.connection_requested",
        occurredAt: ctx.now, safeSummary: "Owner approval requested for provider capabilities: " + plan.requestedCapabilities.join(", "),
        correlationId: ctx.correlationId,
      }};
    });
    return plan;
  }

  async approveConnection(ctx: TenantContext, integrationId: IntegrationId, approvedScopes: readonly string[]): Promise<IntegrationLifecycleRecord> {
    requireOwner(ctx);
    if (!validUtc(ctx.now)) throw new IntegrationLifecycleError("invalid_timestamp", "Lifecycle timestamp must be UTC ISO format.");
    return this.store.transact(ctx, integrationId, (current) => {
      if (!current) throw new IntegrationLifecycleError("record_not_found", "Connection request was not found.");
      if (current.tenantId !== ctx.tenantId) throw new IntegrationLifecycleError("tenant_mismatch", "Connection request is outside the active tenant.");
      if (current.state !== "awaiting_owner_approval") throw new IntegrationLifecycleError("invalid_transition", "Only a pending request can be approved.");
      const scopes = unique(approvedScopes);
      if (scopes.length !== approvedScopes.length || scopes.some((scope) => !current.requestedScopes.includes(scope)) ||
          current.requestedScopes.some((scope) => !scopes.includes(scope))) {
        throw new IntegrationLifecycleError("scope_mismatch", "Approval must exactly match the declared least-privilege scope set.");
      }
      const next = { ...current, state: "authorization_pending" as const, grantedScopes: scopes, ownerApprovedAt: ctx.now, authorizationStartedAt: ctx.now, version: current.version + 1, updatedAt: ctx.now };
      return { next, result: next, audit: { tenantId: ctx.tenantId, integrationId, eventType: "integration.connection_approved", occurredAt: ctx.now, safeSummary: "Owner approved the declared provider scopes; authorization may now be initiated by a separate adapter.", correlationId: ctx.correlationId } };
    });
  }

  async recordAuthorization(ctx: TenantContext, integrationId: IntegrationId, result: {
    outcome: "connected" | "reauthorization_required" | "disconnected";
    grantedScopes?: readonly string[];
    credentialExpiresAt?: string;
    safeErrorCode?: string;
  }): Promise<IntegrationLifecycleRecord> {
    requireTrustedLifecycleActor(ctx);
    validateSafeErrorCode(result.safeErrorCode);
    if (!validUtc(ctx.now)) throw new IntegrationLifecycleError("invalid_timestamp", "Lifecycle timestamp must be UTC ISO format.");
    return this.store.transact(ctx, integrationId, (current) => {
      if (!current) throw new IntegrationLifecycleError("record_not_found", "Connection request was not found.");
      if (current.tenantId !== ctx.tenantId) throw new IntegrationLifecycleError("tenant_mismatch", "Connection request is outside the active tenant.");
      if (current.state !== "authorization_pending") throw new IntegrationLifecycleError("invalid_transition", "Authorization result requires an owner-approved pending authorization.");
      const scopes = unique(result.grantedScopes ?? []);
      if (result.outcome === "connected" &&
          (scopes.length !== (result.grantedScopes ?? []).length || scopes.length !== current.requestedScopes.length ||
           current.requestedScopes.some((scope) => !scopes.includes(scope)))) {
        throw new IntegrationLifecycleError("scope_mismatch", "Provider scopes must exactly match the owner-approved least-privilege set.");
      }
      if (result.outcome !== "connected" && scopes.length > 0) {
        throw new IntegrationLifecycleError("scope_mismatch", "Failed or revoked authorization must not retain granted scopes.");
      }
      if (result.credentialExpiresAt && (!validUtc(result.credentialExpiresAt) || Date.parse(result.credentialExpiresAt) <= Date.parse(ctx.now))) {
        throw new IntegrationLifecycleError("invalid_timestamp", "Credential expiry must be a future UTC timestamp.");
      }
      const next: IntegrationLifecycleRecord = {
        ...current, state: result.outcome, grantedScopes: scopes,
        connectedAt: result.outcome === "connected" ? ctx.now : undefined,
        credentialExpiresAt: result.credentialExpiresAt,
        lastSafeErrorCode: result.safeErrorCode,
        version: current.version + 1, updatedAt: ctx.now,
      };
      return { next, result: next, audit: { tenantId: ctx.tenantId, integrationId, eventType: "integration.authorization_" + result.outcome, occurredAt: ctx.now, safeSummary: result.outcome === "connected" ? "Provider authorization completed with the approved scopes." : "Provider authorization did not produce an active connection.", correlationId: ctx.correlationId } };
    });
  }

  async recordHealth(ctx: TenantContext, integrationId: IntegrationId, health: "healthy" | "degraded" | "unavailable", safeErrorCode?: string): Promise<IntegrationLifecycleRecord> {
    requireTrustedLifecycleActor(ctx);
    validateSafeErrorCode(safeErrorCode);
    if (!validUtc(ctx.now)) throw new IntegrationLifecycleError("invalid_timestamp", "Lifecycle timestamp must be UTC ISO format.");
    return this.store.transact<IntegrationLifecycleRecord>(ctx, integrationId, (current) => {
      if (!current) throw new IntegrationLifecycleError("record_not_found", "Integration lifecycle record was not found.");
      if (current.tenantId !== ctx.tenantId) throw new IntegrationLifecycleError("tenant_mismatch", "Integration is outside the active tenant.");
      if (current.state !== "connected" && current.state !== "degraded") throw new IntegrationLifecycleError("invalid_transition", "Health can be recorded only for an active connection.");
      if (current.credentialExpiresAt && Date.parse(current.credentialExpiresAt) <= Date.parse(ctx.now)) {
        const next = { ...current, state: "reauthorization_required" as const, lastFailedCheckAt: ctx.now, lastSafeErrorCode: "credential_expired", version: current.version + 1, updatedAt: ctx.now };
        return { next, result: next, audit: { tenantId: ctx.tenantId, integrationId, eventType: "integration.reauthorization_required", occurredAt: ctx.now, safeSummary: "Credential expiry detected; provider access is no longer considered usable.", correlationId: ctx.correlationId } };
      }
      const state = health === "healthy" ? "connected" as const : health === "degraded" || health === "unavailable" ? "degraded" as const : "reauthorization_required" as const;
      const next = { ...current, state, lastSuccessfulCheckAt: health === "healthy" ? ctx.now : current.lastSuccessfulCheckAt, lastFailedCheckAt: health === "healthy" ? current.lastFailedCheckAt : ctx.now, lastSafeErrorCode: health === "healthy" ? undefined : safeErrorCode ?? "provider_unavailable", version: current.version + 1, updatedAt: ctx.now };
      return { next, result: next, audit: { tenantId: ctx.tenantId, integrationId, eventType: "integration.health_" + health, occurredAt: ctx.now, safeSummary: health === "healthy" ? "Provider health check succeeded." : "Provider health check reported a problem; dependent decisions may be unavailable.", correlationId: ctx.correlationId } };
    });
  }

  async disconnect(ctx: TenantContext, integrationId: IntegrationId): Promise<IntegrationLifecycleRecord> {
    requireOwner(ctx);
    if (!validUtc(ctx.now)) throw new IntegrationLifecycleError("invalid_timestamp", "Lifecycle timestamp must be UTC ISO format.");
    return this.store.transact(ctx, integrationId, (current) => {
      if (!current) throw new IntegrationLifecycleError("record_not_found", "Integration lifecycle record was not found.");
      if (current.tenantId !== ctx.tenantId) throw new IntegrationLifecycleError("tenant_mismatch", "Integration is outside the active tenant.");
      if (current.state === "catalog_only" || current.state === "unsupported" || current.state === "disconnected") {
        throw new IntegrationLifecycleError("invalid_transition", "This integration has no active connection to revoke.");
      }
      const next = { ...current, state: "disconnected" as const, grantedScopes: [], credentialExpiresAt: undefined, version: current.version + 1, updatedAt: ctx.now };
      return { next, result: next, audit: { tenantId: ctx.tenantId, integrationId, eventType: "integration.disconnected", occurredAt: ctx.now, safeSummary: "Owner revoked the integration connection; credential revocation must be handled by the provider adapter.", correlationId: ctx.correlationId } };
    });
  }
}
