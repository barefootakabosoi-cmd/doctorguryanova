import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { SqlConnection } from "../packages/ai-business-director-postgres/src/sql";
import { PostgresBusinessCycleRunRepository } from "../packages/ai-business-director-postgres/src/cycle-runs";

const tenant = "tenant-cycle";
const context = { tenantId: tenant, actor: { type: "owner", id: "owner-1" }, correlationId: "cycle", now: "2026-12-24T12:00:00.000Z" } as TenantContext;
const run = {
  id: "550e8400-e29b-41d4-a716-446655440001",
  tenantId: tenant as never,
  state: "simulated" as const,
  generatedAt: "2026-12-24T10:00:00.000Z",
  completedAt: "2026-12-24T10:01:00.000Z",
  report: { executionBoundary: "simulation_only_real_actions_require_central_dispatcher" },
};

describe("PostgresBusinessCycleRunRepository", () => {
  it("persists and lists tenant-scoped immutable run snapshots", async () => {
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const connection = { query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      return { rows: [], rowCount: 1 };
    }) } as unknown as SqlConnection;
    const repository = new PostgresBusinessCycleRunRepository(connection);
    await repository.create(context, run);
    await repository.list(context, 10);
    expect(calls[0].sql).toContain("INSERT INTO business_cycle_runs");
    expect(calls[1].sql).toContain("WHERE tenant_id=$1");
    expect(calls[1].values).toEqual([tenant, 10]);
  });

  it("rejects cross-tenant runs, invalid IDs and oversized snapshots before SQL", async () => {
    const connection = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as SqlConnection;
    const repository = new PostgresBusinessCycleRunRepository(connection);
    await expect(repository.create(context, { ...run, tenantId: "tenant-other" as never })).rejects.toThrow(/Cross-tenant/);
    await expect(repository.create(context, { ...run, id: "not-a-uuid" })).rejects.toThrow(/UUIDv4/);
    await expect(repository.create(context, { ...run, report: { payload: "x".repeat(1_100_000) } })).rejects.toThrow(/1 MiB/);
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("appends and reads ordered events while enforcing tenant and size boundaries", async () => {
    const connection = { query: vi.fn(async (sql: string) => {
      if (sql.includes("SELECT tenant_id,run_id,id,sequence")) return { rows: [{
        id: "550e8400-e29b-41d4-a716-446655440002", tenant_id: tenant,
        run_id: run.id, sequence: 1, event: "cycle.started", entity_id: run.id,
        safe_summary: "Started.", occurred_at: new Date("2026-12-24T10:00:00.000Z"),
      }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }) } as unknown as SqlConnection;
    const repository = new PostgresBusinessCycleRunRepository(connection);
    await repository.appendEvent(context, {
      id: "550e8400-e29b-41d4-a716-446655440002", tenantId: tenant as never,
      runId: run.id, sequence: 1, event: "cycle.started", entityId: run.id,
      summary: "Started.", occurredAt: "2026-12-24T10:00:00.000Z",
    });
    const events = await repository.listEvents(context, run.id);
    expect(events[0].sequence).toBe(1);
    await expect(repository.appendEvent(context, {
      id: "550e8400-e29b-41d4-a716-446655440003", tenantId: "tenant-other" as never,
      runId: run.id, sequence: 2, event: "cycle.done", entityId: run.id,
      summary: "Done.", occurredAt: context.now,
    })).rejects.toThrow(/Cross-tenant/);
    expect(connection.query).toHaveBeenCalledTimes(2);
  });
});
