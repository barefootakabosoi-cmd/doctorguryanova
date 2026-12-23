import { describe, expect, it, vi } from "vitest";
import { dispatchBusinessAction } from "../packages/ai-business-director-core/src/dispatcher";
import type {
  ActionExecution,
  BusinessAction,
  CurrencyCode,
  IntegrationInstance,
  PermissionPolicy,
} from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories, TenantUnitOfWork } from "../packages/ai-business-director-core/src/ports";

const context: TenantContext = {
  tenantId: "tenant-a" as TenantContext["tenantId"],
  actor: { type: "ai", id: "agent-1" },
  correlationId: "corr-1",
  now: "2026-12-24T00:00:00.000Z",
};

const action: BusinessAction = {
  id: "action-1" as BusinessAction["id"],
  tenantId: context.tenantId,
  integrationId: "integration-1" as BusinessAction["integrationId"],
  capability: "ads.campaign.update",
  resourceId: "campaign-1",
  operation: "set_daily_budget",
  parameters: { dailyBudgetMinor: 50000 },
  estimatedCost: { amountMinor: 50000, currency: "RUB" as CurrencyCode },
  idempotencyKey: "tenant-a:action-1",
  fingerprint: "sha256:canonical-action-v1",
  requestedBy: "ai",
  createdAt: context.now,
};

const integration: IntegrationInstance = {
  id: action.integrationId,
  tenantId: context.tenantId,
  provider: "demo-ads",
  displayName: "Demo Ads",
  status: "connected",
  connectedAt: context.now,
  capabilities: [{
    key: action.capability,
    mode: "financial",
    description: "Update campaign budget",
    requiresApproval: false,
    supportsIdempotency: true,
    supportsVerification: true,
  }],
};

const policy: PermissionPolicy = {
  id: "policy-1",
  tenantId: context.tenantId,
  integrationId: action.integrationId,
  capability: action.capability,
  resourcePattern: "campaign-*",
  enabled: true,
  approvalMode: "never",
  maxAmount: { amountMinor: 100000, currency: "RUB" as CurrencyCode },
  budgetLimit: { amountMinor: 200000, currency: "RUB" as CurrencyCode },
  budgetId: "budget-1",
  validFrom: "2026-12-01T00:00:00.000Z",
  createdBy: "owner-1" as PermissionPolicy["createdBy"],
  createdAt: context.now,
};

function setup(overrides: {
  approved?: boolean;
  capability?: Partial<IntegrationInstance["capabilities"][number]>;
  execute?: () => Promise<{ providerRequestId: string; safeSummary: string; actualCost?: { amountMinor: number; currency: CurrencyCode } }>;
  verified?: boolean;
  reservationAlreadyExists?: boolean;
  executionEnabled?: boolean;
  executionStopsBeforeProvider?: boolean;
} = {}) {
  const execution: ActionExecution = {
    id: "execution-1" as ActionExecution["id"],
    tenantId: context.tenantId,
    actionId: action.id,
    status: "running",
    attempt: 1,
    startedAt: context.now,
  };
  const repos = {
    actions: {
      get: vi.fn(async () => action),
      transition: vi.fn(async () => true),
    },
    integrations: {
      get: vi.fn(async () => ({
        ...integration,
        capabilities: [{ ...integration.capabilities[0], ...overrides.capability }],
      })),
    },
    policies: { listActive: vi.fn(async () => [policy]) },
    approvals: { isApprovedForAction: vi.fn(async () => overrides.approved ?? false) },
    budgets: {
      reserve: vi.fn(async () => overrides.reservationAlreadyExists
        ? ({ outcome: "already_reserved" as const, reservationId: "reservation-1" })
        : ({ outcome: "reserved" as const, reservationId: "reservation-1" })),
      settle: vi.fn(async () => undefined),
      release: vi.fn(async () => undefined),
    },
    executions: {
      getByAction: vi.fn(async () => []),
      create: vi.fn(async () => undefined),
      transition: vi.fn(async () => true),
    },
    audit: { append: vi.fn(async () => undefined) },
    executionControl: { isExecutionEnabled: vi.fn(async () => {
      if (overrides.executionStopsBeforeProvider) {
        return (repos.executionControl.isExecutionEnabled as ReturnType<typeof vi.fn>).mock.calls.length <= 2;
      }
      return overrides.executionEnabled ?? true;
    }) },
    proposals: { create: vi.fn(async () => undefined), get: vi.fn(async () => null) },
    profiles: { get: vi.fn(async () => null) },
  } as unknown as TenantRepositories;

  const unitOfWork: TenantUnitOfWork = {
    run: vi.fn(async (_ctx, callback) => callback(repos)),
  };
  const execute = vi.fn(overrides.execute ?? (async () => ({
    providerRequestId: "provider-req-1",
    safeSummary: "Campaign budget updated.",
    actualCost: { amountMinor: 42000, currency: "RUB" as CurrencyCode },
  })));
  const verify = vi.fn(async () => ({ verified: overrides.verified ?? true }));
  const adapter = {
    provider: "demo-ads",
    capabilities: [action.capability],
    healthCheck: vi.fn(async () => "healthy" as const),
    execute,
    verify,
  };
  const dependencies = {
    unitOfWork,
    adapterForProvider: vi.fn(() => adapter),
    createExecutionId: () => "execution-1" as ActionExecution["id"],
    createAuditEventId: () => "audit-1",
    now: () => context.now,
  };
  return { repos, execute, verify, adapter, dependencies };
}

describe("AI Business Director action dispatcher", () => {
  it("rechecks policy, reserves budget, executes, verifies and settles actual cost", async () => {
    const state = setup();
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("succeeded");
    expect(state.repos.budgets.reserve).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ budgetId: "budget-1", amountMinor: 50000, idempotencyKey: action.idempotencyKey }),
    );
    expect(state.execute).toHaveBeenCalledOnce();
    expect(state.verify).toHaveBeenCalledOnce();
    expect(state.repos.budgets.settle).toHaveBeenCalledWith(expect.anything(), "reservation-1", 42000);
    expect(state.repos.audit.append).toHaveBeenCalled();
  });

  it("releases a reservation when verified actual spend is zero", async () => {
    const state = setup({
      execute: async () => ({
        providerRequestId: "provider-req-1",
        safeSummary: "No charge was incurred.",
        actualCost: { amountMinor: 0, currency: "RUB" as CurrencyCode },
      }),
    });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("succeeded");
    if (result.outcome === "succeeded") expect(result.budget).toBe("released");
    expect(state.repos.budgets.release).toHaveBeenCalledWith(expect.anything(), "reservation-1", "verified_zero_cost");
    expect(state.repos.budgets.settle).not.toHaveBeenCalled();
  });

  it("does not call the provider when exact owner approval is required but absent", async () => {
    const state = setup();
    const approvalPolicy = { ...policy, approvalMode: "always" as const };
    (state.repos.policies.listActive as ReturnType<typeof vi.fn>).mockResolvedValue([approvalPolicy]);

    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("approval_required");
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.repos.budgets.reserve).not.toHaveBeenCalled();
  });

  it("denies financial capabilities without a concrete capped tenant budget", async () => {
    const state = setup();
    (state.repos.policies.listActive as ReturnType<typeof vi.fn>).mockResolvedValue([{
      ...policy,
      budgetId: undefined,
      budgetLimit: undefined,
    }]);

    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("denied");
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.repos.budgets.reserve).not.toHaveBeenCalled();
  });

  it("redacts credential-like values before writing audit summaries", async () => {
    const state = setup({
      execute: async () => ({
        providerRequestId: "provider-req-1",
        safeSummary: "Updated; Bearer abc.def.ghi; api_key=secret123",
        actualCost: { amountMinor: 42000, currency: "RUB" as CurrencyCode },
      }),
    });

    await dispatchBusinessAction(action.id, context, state.dependencies);

    const auditCalls = (state.repos.audit.append as ReturnType<typeof vi.fn>).mock.calls;
    expect(auditCalls.some(([_ctx, event]) => event.safeSummary.includes("[REDACTED]"))).toBe(true);
    expect(auditCalls.some(([_ctx, event]) => event.safeSummary.includes("secret123"))).toBe(false);
  });

  it("blocks all dispatch when the tenant kill switch is active", async () => {
    const state = setup({ executionEnabled: false });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("denied");
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.adapter.healthCheck).not.toHaveBeenCalled();
  });

  it("cancels and releases a reservation if the tenant kill switch activates before the provider call", async () => {
    const state = setup({ executionStopsBeforeProvider: true });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("denied");
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.repos.budgets.release).toHaveBeenCalledWith(
      expect.anything(),
      "reservation-1",
      "kill_switch_activated_before_provider_call",
    );
    expect(state.repos.executions.transition).toHaveBeenCalledWith(
      expect.anything(),
      "execution-1",
      ["running"],
      "cancelled",
      expect.objectContaining({ status: "cancelled", errorCode: "tenant_execution_kill_switch" }),
    );
  });

  it("requires provider idempotency and verification guarantees", async () => {
    const state = setup({ capability: { supportsIdempotency: false } });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("denied");
    expect(state.execute).not.toHaveBeenCalled();
  });

  it("does not execute again when an idempotent reservation already exists", async () => {
    const state = setup({ reservationAlreadyExists: true });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("denied");
    expect(state.execute).not.toHaveBeenCalled();
    expect(state.repos.budgets.release).not.toHaveBeenCalled();
  });

  it("holds the reservation when provider outcome is unknown", async () => {
    const state = setup({ execute: async () => { throw new Error("network timeout"); } });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("failed");
    if (result.outcome === "failed") expect(result.budget).toBe("held_for_reconciliation");
    expect(state.repos.budgets.release).not.toHaveBeenCalled();
  });

  it("does not retry or release budget when provider result cannot be verified", async () => {
    const state = setup({ verified: false });
    const result = await dispatchBusinessAction(action.id, context, state.dependencies);

    expect(result.outcome).toBe("verification_failed");
    expect(state.execute).toHaveBeenCalledOnce();
    expect(state.repos.budgets.release).not.toHaveBeenCalled();
  });
});
