import { describe, expect, it } from "vitest";
import { evaluateActionPermission } from "../packages/ai-business-director-core/src/permissions";
import type { BusinessAction, CurrencyCode, PermissionPolicy } from "../packages/ai-business-director-core/src/contracts";

const action: BusinessAction = {
  id: "action-1" as BusinessAction["id"],
  tenantId: "tenant-a" as BusinessAction["tenantId"],
  integrationId: "integration-a" as BusinessAction["integrationId"],
  capability: "ads.campaign.update",
  resourceId: "campaign-123",
  operation: "update_budget",
  parameters: { dailyBudgetMinor: 50000 },
  estimatedCost: { amountMinor: 50000, currency: "RUB" as CurrencyCode },
  idempotencyKey: "idem-1",
  fingerprint: "sha256:action-1-v1",
  requestedBy: "ai",
  createdAt: "2026-12-23T12:00:00.000Z",
};

const policy: PermissionPolicy = {
  id: "policy-1",
  tenantId: "tenant-a" as PermissionPolicy["tenantId"],
  integrationId: "integration-a" as PermissionPolicy["integrationId"],
  capability: "ads.campaign.update",
  resourcePattern: "campaign-*",
  enabled: true,
  approvalMode: "never",
  maxAmount: { amountMinor: 100000, currency: "RUB" as CurrencyCode },
  budgetLimit: { amountMinor: 200000, currency: "RUB" as CurrencyCode },
  validFrom: "2026-12-01T00:00:00.000Z",
  validUntil: "2027-01-01T00:00:00.000Z",
  createdBy: "owner-a" as PermissionPolicy["createdBy"],
  createdAt: "2026-12-01T00:00:00.000Z",
};

const context = { tenantId: "tenant-a", now: "2026-12-23T12:00:00.000Z" };

describe("AI Business Director permission engine", () => {
  it("allows an action inside an explicit tenant policy and budget", () => {
    expect(evaluateActionPermission(action, [policy], { ...context, budgetSpent: { amountMinor: 100000, currency: action.estimatedCost!.currency } }).outcome).toBe("allow");
  });

  it("denies cross-tenant actions even if a policy exists for the other tenant", () => {
    expect(evaluateActionPermission({ ...action, tenantId: "tenant-b" as BusinessAction["tenantId"] }, [policy], context).outcome).toBe("deny");
  });

  it("denies when no matching policy exists", () => {
    expect(evaluateActionPermission(action, [], context).outcome).toBe("deny");
  });

  it("denies actions that exceed per-action or cumulative budget limits", () => {
    expect(evaluateActionPermission({ ...action, estimatedCost: { amountMinor: 100001, currency: action.estimatedCost!.currency } }, [policy], context).outcome).toBe("deny");
    expect(evaluateActionPermission(action, [policy], { ...context, budgetSpent: { amountMinor: 160000, currency: action.estimatedCost!.currency } }).outcome).toBe("deny");
  });

  it("requires explicit approval when policy says always", () => {
    const approvalPolicy = { ...policy, approvalMode: "always" as const };
    expect(evaluateActionPermission(action, [approvalPolicy], context).outcome).toBe("approval_required");
    expect(evaluateActionPermission(action, [approvalPolicy], { ...context, approvedActionId: action.id, approvedActionFingerprint: action.fingerprint }).outcome).toBe("allow");
  });

  it("denies expired, revoked, disabled, wrong-resource and wrong-currency policies", () => {
    expect(evaluateActionPermission(action, [{ ...policy, validUntil: "2026-12-20T00:00:00.000Z" }], context).outcome).toBe("deny");
    expect(evaluateActionPermission(action, [{ ...policy, revokedAt: context.now }], context).outcome).toBe("deny");
    expect(evaluateActionPermission(action, [{ ...policy, enabled: false }], context).outcome).toBe("deny");
    expect(evaluateActionPermission({ ...action, resourceId: "another-campaign" }, [policy], context).outcome).toBe("deny");
    expect(evaluateActionPermission({ ...action, estimatedCost: { amountMinor: 1000, currency: "EUR" as CurrencyCode } }, [policy], context).outcome).toBe("deny");
  });

  it("requires owner approval above a separate threshold while preserving the hard ceiling", () => {
    const thresholdPolicy = { ...policy, approvalMode: "above_limit" as const, approvalThreshold: { amountMinor: 25000, currency: "RUB" as CurrencyCode } };
    expect(evaluateActionPermission(action, [thresholdPolicy], context).outcome).toBe("approval_required");
    expect(evaluateActionPermission(action, [thresholdPolicy], { ...context, approvedActionId: action.id, approvedActionFingerprint: action.fingerprint }).outcome).toBe("allow");
  });

  it("denies malformed policy limits and unsafe budget arithmetic", () => {
    const malformedPolicy = { ...policy, maxAmount: { amountMinor: -1, currency: "RUB" as CurrencyCode } };
    expect(evaluateActionPermission(action, [malformedPolicy], context).outcome).toBe("deny");

    const nearMaxSafeInteger = { amountMinor: Number.MAX_SAFE_INTEGER - 10, currency: "RUB" as CurrencyCode };
    expect(evaluateActionPermission(action, [policy], { ...context, budgetSpent: nearMaxSafeInteger }).outcome).toBe("deny");
  });

  it("requires approval to match the exact immutable action fingerprint", () => {
    const approval = { ...context, approvedActionId: action.id, approvedActionFingerprint: "sha256:stale-payload" };
    expect(evaluateActionPermission(action, [{ ...policy, approvalMode: "always" }], approval).outcome).toBe("approval_required");
    expect(evaluateActionPermission({ ...action, fingerprint: "" }, [policy], context).outcome).toBe("deny");
  });

  it("requires an idempotency key", () => {
    expect(evaluateActionPermission({ ...action, idempotencyKey: " " }, [policy], context).outcome).toBe("deny");
  });
});
