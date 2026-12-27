import { describe, expect, it, vi } from "vitest";
import type { TenantContext, TenantRepositories } from "../packages/ai-business-director-core/src/ports";
import type { ActionId, IntegrationId, TenantId } from "../packages/ai-business-director-core/src/contracts";
import { PostgresModelGatewayBudget } from "../packages/ai-business-director-postgres/src/model-gateway-budget";
import type { SqlConnection, SqlQueryResult } from "../packages/ai-business-director-postgres/src/sql";

const tenantId = "11111111-1111-4111-8111-111111111111" as TenantId;
const integrationId = "33333333-3333-4333-8333-333333333333" as IntegrationId;
const context: TenantContext = {
  tenantId, actor: { type: "owner", id: "owner-1" },
  correlationId: "budget-test", now: "2026-12-28T00:00:00.000Z",
};

function makeHarness(approvalMode: "never" | "always" = "never", resourcePattern = "*") {
  let persistedAction: Record<string, unknown> | null = null;
  const reservationCalls: unknown[] = [];
  const settle = vi.fn(async () => undefined);
  const release = vi.fn(async () => undefined);
  const reserve = vi.fn(async (_ctx: TenantContext, request: Record<string, unknown>) => {
    reservationCalls.push(request);
    return { outcome: reservationCalls.length === 1 ? "reserved" as const : "already_reserved" as const, reservationId: "reservation-1" };
  });
  const createAction = vi.fn(async (_ctx: TenantContext, action: Record<string, unknown>) => {
    persistedAction = {
      id: action.id, action_fingerprint: action.fingerprint,
      estimated_amount_minor: (action.estimatedCost as { amountMinor: number }).amountMinor,
      currency: (action.estimatedCost as { currency: string }).currency,
      integration_id: action.integrationId, capability: action.capability,
    };
  });
  const policy = {
    id: "policy-1", tenantId, integrationId, capability: "model.generate",
    resourcePattern, enabled: true, approvalMode,
    maxAmount: { amountMinor: 500, currency: "EUR" },
    budgetId: "budget-1", budgetLimit: { amountMinor: 5000, currency: "EUR" },
    validFrom: "2026-01-01T00:00:00.000Z", createdBy: "owner-1",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const repositories = {
    policies: { listActive: vi.fn(async () => [policy]) },
    actions: { create: createAction },
    budgets: { reserve, settle, release },
  } as unknown as TenantRepositories;
  const connection: SqlConnection = {
    async query<Row = Record<string, unknown>>(sql: string): Promise<SqlQueryResult<Row>> {
      if (sql.includes("FROM business_actions")) {
        return { rows: (persistedAction ? [persistedAction] : []) as Row[], rowCount: persistedAction ? 1 : 0 };
      }
      if (sql.includes("FROM budget_reservations")) {
        return { rows: [{ id: "reservation-1", status: "reserved" } as Row], rowCount: 1 };
      }
      return { rows: [], rowCount: null };
    },
    release: () => undefined,
  };
  const unitOfWork = {
    run: async <T>(_ctx: TenantContext, callback: (repos: TenantRepositories) => Promise<T>) => callback(repositories),
    runWithConnection: async <T>(_ctx: TenantContext, callback: (repos: TenantRepositories, conn: SqlConnection) => Promise<T>) => callback(repositories, connection),
  };
  const budget = new PostgresModelGatewayBudget(context, unitOfWork, {
    integrationId, budgetId: "budget-1", policyId: "policy-1",
    capability: "model.generate", currency: "EUR",
  });
  return { budget, reserve, settle, release, createAction, reservationCalls };
}

describe("Postgres Model Gateway budget bridge", () => {
  it("uses a standing owner-approved policy and persists idempotent reservations", async () => {
    const h = makeHarness();
    expect(await h.budget.reserve(tenantId, 250, "EUR", "discovery:run-1")).toBe(true);
    expect(h.createAction).toHaveBeenCalledTimes(1);
    expect(h.reserve).toHaveBeenCalledTimes(1);
    expect(await h.budget.reserve(tenantId, 250, "EUR", "discovery:run-1")).toBe(true);
    expect(h.createAction).toHaveBeenCalledTimes(1);
    expect(h.reserve).toHaveBeenCalledTimes(2);
    await h.budget.settle(tenantId, "discovery:run-1", 175);
    expect(h.settle).toHaveBeenCalledWith(context, "reservation-1", 175);
    await h.budget.release(tenantId, "discovery:run-1");
    expect(h.release).toHaveBeenCalledWith(context, "reservation-1", expect.any(String));
  });

  it("rejects policies whose resource scope excludes the model gateway", async () => {\n    const scopedElsewhere = makeHarness("never", "analytics/*");\n    expect(await scopedElsewhere.budget.reserve(tenantId, 100, "EUR", "run-resource-scope")).toBe(false);\n    expect(scopedElsewhere.createAction).not.toHaveBeenCalled();\n  });\n\n  it("fails closed without standing owner approval, beyond the policy cap, or across tenants", async () => {
    const noStandingApproval = makeHarness("always");
    expect(await noStandingApproval.budget.reserve(tenantId, 100, "EUR", "run-2")).toBe(false);
    expect(noStandingApproval.createAction).not.toHaveBeenCalled();

    const capped = makeHarness();
    expect(await capped.budget.reserve(tenantId, 501, "EUR", "run-3")).toBe(false);
    expect(capped.createAction).not.toHaveBeenCalled();

    const crossTenant = makeHarness();
    expect(await crossTenant.budget.reserve("22222222-2222-4222-8222-222222222222", 100, "EUR", "run-4")).toBe(false);
    expect(crossTenant.createAction).not.toHaveBeenCalled();
  });
});
