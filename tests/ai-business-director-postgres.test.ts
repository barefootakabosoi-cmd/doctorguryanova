import { describe, expect, it, vi } from "vitest";
import type { BusinessAction } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext, TenantRepositories } from "../packages/ai-business-director-core/src/ports";
import { PostgresBudgetReservationRepository } from "../packages/ai-business-director-postgres/src/budget-reservations";
import { PostgresTenantUnitOfWork } from "../packages/ai-business-director-postgres/src/transaction";
import { PostgresTenantRepositories } from "../packages/ai-business-director-postgres/src/repositories";
import type { SqlConnection, SqlPool } from "../packages/ai-business-director-postgres/src/sql";

const context: TenantContext = {
  tenantId: "tenant-1" as TenantContext["tenantId"],
  actor: { type: "owner", id: "owner-1" },
  correlationId: "corr-1",
  now: "2026-12-24T10:00:00.000Z",
};

function sqlConnection(
  handler: (sql: string, values?: readonly unknown[]) => { rows: unknown[]; rowCount?: number },
) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const connection = {
    query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      return handler(sql, values);
    }),
    release: vi.fn(),
  } as unknown as SqlConnection;
  return { connection, calls };
}

const budgetRow = {
  budget_limit_minor: "100000",
  spent_minor: "10000",
  budget_currency: "RUB",
  budget_status: "active",
  period_start: "2026-12-01T00:00:00.000Z",
  period_end: "2027-01-01T00:00:00.000Z",
  policy_budget_limit_minor: "80000",
  policy_currency: "RUB",
  policy_enabled: true,
  policy_revoked_at: null,
  policy_valid_from: "2026-12-01T00:00:00.000Z",
  policy_valid_until: null,
  action_idempotency_key: "tenant-1:action-1",
  action_estimated_amount_minor: "20000",
  action_currency: "RUB",
};

const reservationRequest = {
  policyId: "policy-1",
  budgetId: "budget-1",
  actionId: "action-1",
  actionFingerprint: "sha256:canonical-action-v1",
  idempotencyKey: "tenant-1:action-1",
  amountMinor: 20000,
  currency: "RUB",
};

describe("PostgreSQL tenant transaction boundary", () => {
  it("authenticates membership before opening a transaction and scopes RLS locally", async () => {
    const order: string[] = [];
    const connection = {
      query: vi.fn(async (sql: string) => {
        order.push(sql);
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(() => order.push("RELEASE")),
    } as unknown as SqlConnection;
    const pool: SqlPool = { connect: vi.fn(async () => { order.push("CONNECT"); return connection; }) };
    const membership = {
      assertActiveMembership: vi.fn(async () => { order.push("AUTH"); }),
      assertActiveMembershipInTransaction: vi.fn(async () => { order.push("AUTH_IN_TX"); }),
    };
    const repositories = {} as TenantRepositories;
    const uow = new PostgresTenantUnitOfWork(pool, membership, () => repositories);

    const result = await uow.run(context, async (repos) => {
      expect(repos).toBe(repositories);
      order.push("CALLBACK");
      return "ok";
    });

    expect(result).toBe("ok");
    expect(order).toEqual([
      "AUTH",
      "CONNECT",
      "BEGIN",
      "SELECT set_config('app.tenant_id', $1, true)",
      "AUTH_IN_TX",
      "CALLBACK",
      "COMMIT",
      "RELEASE",
    ]);
    expect(connection.query).toHaveBeenNthCalledWith(
      2,
      "SELECT set_config('app.tenant_id', $1, true)",
      [context.tenantId],
    );
  });

  it("exposes the scoped connection only inside the authorized transaction callback", async () => {
    const connection = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    } as unknown as SqlConnection;
    const pool: SqlPool = { connect: vi.fn(async () => connection) };
    const membership = {
      assertActiveMembership: vi.fn(async () => undefined),
      assertActiveMembershipInTransaction: vi.fn(async () => undefined),
    };
    const repositories = {} as TenantRepositories;
    const uow = new PostgresTenantUnitOfWork(pool, membership, () => repositories);

    const result = await uow.runWithConnection(context, async (repos, scopedConnection) => {
      expect(repos).toBe(repositories);
      expect(scopedConnection).toBe(connection);
      return "read-only snapshot";
    });

    expect(result).toBe("read-only snapshot");
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it("rolls back on callback failure and always releases the pooled connection", async () => {
    const statements: string[] = [];
    const connection = {
      query: vi.fn(async (sql: string) => {
        statements.push(sql);
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as SqlConnection;
    const pool: SqlPool = { connect: vi.fn(async () => connection) };
    const membership = {
      assertActiveMembership: vi.fn(async () => undefined),
      assertActiveMembershipInTransaction: vi.fn(async () => undefined),
    };
    const uow = new PostgresTenantUnitOfWork(pool, membership, () => ({} as TenantRepositories));

    await expect(uow.run(context, async () => { throw new Error("test failure"); })).rejects.toThrow("test failure");

    expect(statements).toEqual(["BEGIN", "SELECT set_config('app.tenant_id', $1, true)", "ROLLBACK"]);
    expect(connection.release).toHaveBeenCalledOnce();
  });
  it("discards a pooled connection if rollback itself fails", async () => {
    const connection = {
      query: vi.fn(async (sql: string) => {
        if (sql === "ROLLBACK") throw new Error("connection lost");
        return { rows: [], rowCount: 0 };
      }),
      release: vi.fn(),
    } as unknown as SqlConnection;
    const pool: SqlPool = { connect: vi.fn(async () => connection) };
    const membership = {
      assertActiveMembership: vi.fn(async () => undefined),
      assertActiveMembershipInTransaction: vi.fn(async () => undefined),
    };
    const uow = new PostgresTenantUnitOfWork(pool, membership, () => ({} as TenantRepositories));

    await expect(uow.run(context, async () => { throw new Error("original failure"); }))
      .rejects.toThrow("original failure");

    expect(connection.release).toHaveBeenCalledWith(true);
  });
});

describe("PostgreSQL atomic budget reservation", () => {
  it("locks action and budget, then atomically writes reservation and ledger", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          idempotency_key: reservationRequest.idempotencyKey,
          action_fingerprint: reservationRequest.actionFingerprint,
          estimated_amount_minor: "20000",
          currency: "RUB",
        }] };
      }
      if (sql.includes("FROM budgets b") && sql.includes("JOIN permission_policies")) {
        return { rows: [budgetRow] };
      }
      if (sql.includes("FROM budget_reservations") && sql.includes("idempotency_key =")) {
        return { rows: [] };
      }
      if (sql.includes("FROM budget_ledger")) return { rows: [{ policy_spent_minor: "0" }] };
      if (sql.includes("SUM(amount_minor)")) {
        return { rows: [{ total_reserved_minor: "20000", policy_reserved_minor: "20000" }] };
      }
      if (sql.includes("INSERT INTO budget_reservations")) return { rows: [{ id: "reservation-1" }] };
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    const result = await repository.reserve(context, reservationRequest);

    expect(result).toEqual({ outcome: "reserved", reservationId: "reservation-1" });
    const actionLockIndex = calls.findIndex((call) => call.sql.includes("FROM business_actions") && call.sql.includes("FOR UPDATE"));
    const budgetLockIndex = calls.findIndex((call) => call.sql.includes("FROM budgets b"));
    const reservationInsertIndex = calls.findIndex((call) => call.sql.includes("INSERT INTO budget_reservations"));
    const ledgerInsertIndex = calls.findIndex((call) => call.sql.includes("INSERT INTO budget_ledger"));
    expect(actionLockIndex).toBeLessThan(budgetLockIndex);
    expect(budgetLockIndex).toBeLessThan(reservationInsertIndex);
    expect(reservationInsertIndex).toBeLessThan(ledgerInsertIndex);
    expect(calls[ledgerInsertIndex].sql).toContain("'reserve'");
    expect(calls[ledgerInsertIndex].values?.[5]).toBe(20000);
  });

  it("rejects an action whose persisted idempotency key differs from the request", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions") && sql.includes("FOR UPDATE")) {
        return { rows: [{ idempotency_key: "different-key" }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    const result = await repository.reserve(context, reservationRequest);

    expect(result).toEqual({ outcome: "denied", reason: "idempotency_conflict" });
    expect(calls.some((call) => call.sql.includes("FROM budgets b"))).toBe(false);
  });

  it("rejects a changed immutable action fingerprint before touching the budget", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          idempotency_key: reservationRequest.idempotencyKey,
          action_fingerprint: "sha256:changed-payload",
          estimated_amount_minor: "20000",
          currency: "RUB",
        }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    const result = await repository.reserve(context, reservationRequest);

    expect(result).toEqual({ outcome: "denied", reason: "idempotency_conflict" });
    expect(calls.some((call) => call.sql.includes("FROM budgets b"))).toBe(false);
  });

  it("denies a reservation that would exceed the smaller policy or budget ceiling", async () => {
    const { connection } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions")) return { rows: [{
          idempotency_key: reservationRequest.idempotencyKey,
          action_fingerprint: reservationRequest.actionFingerprint,
          estimated_amount_minor: "20000",
          currency: "RUB",
        }] };
      if (sql.includes("FROM budgets b")) return { rows: [budgetRow] };
      if (sql.includes("FROM budget_reservations") && sql.includes("idempotency_key =")) return { rows: [] };
      if (sql.includes("FROM budget_ledger")) return { rows: [{ policy_spent_minor: "0" }] };
      if (sql.includes("SUM(amount_minor)")) {
        return { rows: [{ total_reserved_minor: "70000", policy_reserved_minor: "70000" }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    const result = await repository.reserve(context, reservationRequest);

    expect(result).toEqual({ outcome: "denied", reason: "budget_exceeded" });
    expect(connection.query).not.toHaveBeenCalledWith(
      expect.stringContaining("INSERT INTO budget_reservations"),
      expect.anything(),
    );
  });

  it("enforces the policy cumulative ceiling independently of the shared tenant budget", async () => {
    const { connection } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          idempotency_key: reservationRequest.idempotencyKey,
          action_fingerprint: reservationRequest.actionFingerprint,
          estimated_amount_minor: "20000",
          currency: "RUB",
        }] };
      }
      if (sql.includes("FROM budgets b") && sql.includes("JOIN permission_policies")) return { rows: [budgetRow] };
      if (sql.includes("FROM budget_reservations") && sql.includes("idempotency_key =")) return { rows: [] };
      if (sql.includes("FROM budget_ledger")) return { rows: [{ policy_spent_minor: "70000" }] };
      if (sql.includes("SUM(amount_minor)")) {
        return { rows: [{ total_reserved_minor: "0", policy_reserved_minor: "0" }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    const result = await repository.reserve(context, reservationRequest);

    expect(result).toEqual({ outcome: "denied", reason: "budget_exceeded" });
  });

  it("settles actual spend and releases unused reservation in one transaction", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM budget_reservations") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          id: "reservation-1",
          tenant_id: context.tenantId,
          budget_id: "budget-1",
          policy_id: "policy-1",
          action_id: "action-1",
          idempotency_key: reservationRequest.idempotencyKey,
          amount_minor: "20000",
          currency: "RUB",
          status: "reserved",
        }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    await repository.settle(context, "reservation-1", 15000);

    expect(calls.some((call) => call.sql.includes("UPDATE budgets SET spent_minor = spent_minor +") && call.values?.[2] === 15000)).toBe(true);
    expect(calls.some((call) => call.sql.includes("entry_type") && call.values?.[5] === "settle" && call.values?.[6] === 15000)).toBe(true);
    expect(calls.some((call) => call.sql.includes("entry_type") && call.values?.[5] === "release" && call.values?.[6] === 5000)).toBe(true);
  });

  it("treats identical settlement retries as idempotent but rejects conflicting amounts", async () => {
    const { connection } = sqlConnection((sql) => {
      if (sql.includes("FROM budget_reservations") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          id: "reservation-1",
          tenant_id: context.tenantId,
          budget_id: "budget-1",
          policy_id: "policy-1",
          action_id: "action-1",
          idempotency_key: reservationRequest.idempotencyKey,
          amount_minor: "20000",
          currency: "RUB",
          status: "settled",
        }] };
      }
      if (sql.includes("FROM budget_ledger") && sql.includes("entry_type = 'settle'")) {
        return { rows: [{ amount_minor: "15000" }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    await expect(repository.settle(context, "reservation-1", 15000)).resolves.toBeUndefined();
    await expect(repository.settle(context, "reservation-1", 14000)).rejects.toThrow("Conflicting settlement amount");
  });

  it("rejects settlement above the approved reservation without changing records", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM budget_reservations") && sql.includes("FOR UPDATE")) {
        return { rows: [{
          id: "reservation-1",
          tenant_id: context.tenantId,
          budget_id: "budget-1",
          policy_id: "policy-1",
          action_id: "action-1",
          idempotency_key: reservationRequest.idempotencyKey,
          amount_minor: "20000",
          currency: "RUB",
          status: "reserved",
        }] };
      }
      return { rows: [] };
    });
    const repository = new PostgresBudgetReservationRepository(connection);

    await expect(repository.settle(context, "reservation-1", 20001)).rejects.toThrow("exceeds the approved reservation");
    expect(calls.some((call) => call.sql.startsWith("UPDATE") || call.sql.startsWith("INSERT"))).toBe(false);
  });
});

describe("PostgreSQL tenant repositories", () => {
  it("fails closed when no tenant execution-control row exists", async () => {
    const { connection } = sqlConnection(() => ({ rows: [] }));
    const repositories = new PostgresTenantRepositories(connection);

    await expect(repositories.executionControl.isExecutionEnabled(context)).resolves.toBe(false);
  });

  it("requires the latest exact-scope approval from an active owner", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM approvals a")) {
        return { rows: [{ decision: "approved", valid_until: null }] };
      }
      return { rows: [] };
    });
    const repositories = new PostgresTenantRepositories(connection);
    const action = {
      id: "action-1",
      tenantId: context.tenantId,
      integrationId: "integration-1",
      capability: "ads.campaign.update",
      resourceId: "campaign-1",
      operation: "set_daily_budget",
      parameters: { dailyBudgetMinor: 20000 },
      estimatedCost: { amountMinor: 20000, currency: "RUB" },
      idempotencyKey: "tenant-1:action-1",
      fingerprint: "sha256:canonical-action-v1",
      requestedBy: "ai",
      createdAt: context.now,
    } as unknown as BusinessAction;

    await expect(repositories.approvals.isApprovedForAction(context, action)).resolves.toBe(true);
    const approvalQuery = calls.find((call) => call.sql.includes("FROM approvals a"));
    expect(approvalQuery?.sql).toContain("m.role = 'owner' AND m.status = 'active'");
    expect(approvalQuery?.sql).toContain("a.action_fingerprint = $2");
    expect(approvalQuery?.sql).toContain("FOR SHARE OF a, m");
    expect(approvalQuery?.values).toEqual([
      context.tenantId,
      action.fingerprint,
      action.id,
      action.integrationId,
      action.capability,
      action.resourceId,
    ]);
  });

  it("locks actions but reads active policies without a write lock", async () => {
    const { connection, calls } = sqlConnection((sql) => {
      if (sql.includes("FROM business_actions")) return { rows: [] };
      if (sql.includes("FROM permission_policies")) return { rows: [] };
      return { rows: [] };
    });
    const repositories = new PostgresTenantRepositories(connection);

    await repositories.actions.get(context, "action-1");
    await repositories.policies.listActive(context, "integration-1", "ads.campaign.update");

    expect(calls[0].sql).toContain("FOR UPDATE");
    expect(calls[1].sql).not.toContain("FOR SHARE");
  });

  it("rejects expired owner approvals", async () => {
    const { connection } = sqlConnection((sql) => {
      if (sql.includes("FROM approvals a")) {
        return { rows: [{ decision: "approved", valid_until: "2026-12-23T00:00:00.000Z" }] };
      }
      return { rows: [] };
    });
    const repositories = new PostgresTenantRepositories(connection);
    const action = {
      id: "action-1",
      tenantId: context.tenantId,
      integrationId: "integration-1",
      capability: "ads.campaign.update",
      resourceId: "campaign-1",
      operation: "set_daily_budget",
      parameters: {},
      idempotencyKey: "tenant-1:action-1",
      fingerprint: "sha256:canonical-action-v1",
      requestedBy: "ai",
      createdAt: context.now,
    } as unknown as BusinessAction;

    await expect(repositories.approvals.isApprovedForAction(context, action)).resolves.toBe(false);
  });
});
