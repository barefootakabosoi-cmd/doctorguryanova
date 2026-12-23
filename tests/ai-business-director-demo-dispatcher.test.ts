import { describe, expect, it, vi } from "vitest";
import { dispatchBusinessAction } from "../packages/ai-business-director-core/src/dispatcher";
import { DemoAdsAdapter } from "../packages/ai-business-director-demo-adapter/src";
import type { BusinessAction, IntegrationInstance, PermissionPolicy, TenantId, CurrencyCode } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories, TenantUnitOfWork } from "../packages/ai-business-director-core/src/ports";

const tenantId = "tenant-demo" as TenantId;
const now = "2026-12-24T00:00:00.000Z";
const context: TenantContext = {
  tenantId,
  actor: { type: "ai", id: "seo-director" },
  correlationId: "demo-e2e",
  now,
};
const action: BusinessAction = {
  id: "action-demo" as BusinessAction["id"],
  tenantId,
  integrationId: "integration-demo" as BusinessAction["integrationId"],
  capability: "ads.campaign.write",
  resourceId: "campaign-demo",
  operation: "pause_campaign",
  parameters: { campaignId: "campaign-demo" },
  idempotencyKey: "tenant-demo:action-demo",
  fingerprint: "sha256:demo-action-fingerprint",
  requestedBy: "ai",
  createdAt: now,
};
const integration: IntegrationInstance = {
  id: action.integrationId,
  tenantId,
  provider: "demo-ads",
  displayName: "Demo Ads",
  status: "connected",
  connectedAt: now,
  capabilities: [{
    key: "ads.campaign.write",
    mode: "write",
    description: "Simulate pausing a campaign",
    requiresApproval: false,
    supportsIdempotency: true,
    supportsVerification: true,
  }],
};
const policy: PermissionPolicy = {
  id: "policy-demo",
  tenantId,
  integrationId: action.integrationId,
  capability: action.capability,
  resourcePattern: "campaign-*",
  enabled: true,
  approvalMode: "never",
  validFrom: "2026-12-01T00:00:00.000Z",
  createdBy: "owner-demo" as PermissionPolicy["createdBy"],
  createdAt: now,
};

function harness(options: { approved?: boolean; approvalMode?: PermissionPolicy["approvalMode"] } = {}) {
  const executionControl = { isExecutionEnabled: vi.fn(async () => true) };
  const repositories = {
    actions: { get: vi.fn(async () => action), transition: vi.fn(async () => true) },
    integrations: { get: vi.fn(async () => integration), list: vi.fn(async () => [integration]) },
    policies: { listActive: vi.fn(async () => [{ ...policy, approvalMode: options.approvalMode ?? "never" }]) },
    approvals: { isApprovedForAction: vi.fn(async () => options.approved ?? false) },
    budgets: { reserve: vi.fn(), settle: vi.fn(), release: vi.fn() },
    proposals: { create: vi.fn(), get: vi.fn() },
    executions: {
      getByAction: vi.fn(async () => []),
      create: vi.fn(async () => undefined),
      transition: vi.fn(async () => true),
    },
    audit: { append: vi.fn(async () => undefined) },
    executionControl,
    profiles: { get: vi.fn(async () => null) },
  } as unknown as TenantRepositories;
  const unitOfWork: TenantUnitOfWork = {
    run: vi.fn(async (_ctx, callback) => callback(repositories)),
  };
  const adapter = new DemoAdsAdapter();
  const result = dispatchBusinessAction(action.id, context, {
    unitOfWork,
    adapterForProvider: (provider) => provider === "demo-ads" ? adapter : undefined,
    createExecutionId: () => "execution-demo" as never,
    createAuditEventId: () => "audit-demo",
    now: () => now,
  });
  return { result, repositories, adapter };
}

describe("dispatcher + Demo Ads Adapter end-to-end", () => {
  it("runs permission checks, calls the real demo adapter, verifies and audits a simulated action", async () => {
    const state = harness();
    const result = await state.result;
    expect(result.outcome).toBe("succeeded");
    if (result.outcome === "succeeded") {
      expect(result.safeSummary).toContain("[DEMO ONLY]");
      expect(result.budget).toBe("not_applicable");
    }
    expect(state.repositories.approvals.isApprovedForAction).toHaveBeenCalledOnce();
    expect(state.repositories.executions.create).toHaveBeenCalledOnce();
    expect(state.repositories.executions.transition).toHaveBeenCalledWith(
      expect.anything(),
      "execution-demo",
      ["running"],
      "succeeded",
      expect.objectContaining({ status: "succeeded" }),
    );
    expect(state.repositories.audit.append).toHaveBeenCalled();
    const duplicate = await dispatchBusinessAction(action.id, context, {
      unitOfWork: {
        run: vi.fn(async (_ctx, callback) => callback({
          ...state.repositories,
          executions: {
            ...state.repositories.executions,
            getByAction: vi.fn(async () => [{
              id: "execution-demo",
              tenantId,
              actionId: action.id,
              status: "succeeded",
              attempt: 1,
            }]),
          },
        } as unknown as TenantRepositories)),
      },
      adapterForProvider: () => state.adapter,
      createExecutionId: () => "execution-demo" as never,
      createAuditEventId: () => "audit-duplicate",
      now: () => now,
    });
    expect(duplicate.outcome).toBe("already_processed");
  });

  it("does not call the demo provider when owner approval is required but missing", async () => {
    const state = harness({ approvalMode: "always" });
    const result = await state.result;
    expect(result.outcome).toBe("approval_required");
    expect(state.repositories.executions.create).not.toHaveBeenCalled();
    expect(state.repositories.audit.append).toHaveBeenCalled();
  });

  it("does not call the demo provider when the tenant kill switch is disabled", async () => {
    const state = harness();
    (state.repositories.executionControl.isExecutionEnabled as ReturnType<typeof vi.fn>)
      .mockResolvedValue(false);
    const result = await state.result;
    expect(result.outcome).toBe("denied");
    expect(state.repositories.executions.create).not.toHaveBeenCalled();
  });
});
