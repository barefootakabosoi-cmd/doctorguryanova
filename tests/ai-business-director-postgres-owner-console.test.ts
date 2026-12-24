import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { SqlConnection } from "../packages/ai-business-director-postgres/src/sql";
import { PostgresOwnerConsoleReader } from "../packages/ai-business-director-postgres/src/owner-console";
import { buildOwnerConsoleOverview } from "../packages/ai-business-director-owner-console/src";

describe("PostgresOwnerConsoleReader", () => {
  it("builds a read-only tenant snapshot from persisted records", async () => {
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const connection = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("FROM proposals")) return { rows: [{
          id: "proposal-1", tenant_id: "tenant-a", title: "Improve conversion",
          status: "awaiting_approval", created_at: "2026-12-24T10:00:00.000Z",
          scenarios: [{ estimatedCost: { amountMinor: 15000, currency: "RUB" } }],
        }], rowCount: 1 };
        if (sql.includes("FROM action_executions")) return { rows: [{
          id: "execution-1", tenant_id: "tenant-a", status: "verification_failed",
          created_at: "2026-12-24T09:00:00.000Z", finished_at: null,
          safe_error_code: "verification_timeout",
        }], rowCount: 1 };
        if (sql.includes("FROM integration_instances")) return { rows: [{
          id: "integration-1", tenant_id: "tenant-a", provider: "yandex-metrica",
          status: "reauthorization_required", last_verified_at: null,
        }], rowCount: 1 };
        if (sql.includes("FROM budgets")) return { rows: [{
          id: "budget-1", tenant_id: "tenant-a", currency: "RUB",
          limit_minor: 100000, spent_minor: 20000, committed_minor: 10000,
        }], rowCount: 1 };
        if (sql.includes("FROM audit_events")) return { rows: [{
          id: "audit-1", tenant_id: "tenant-a", actor_type: "owner",
          event_type: "proposal.reviewed", entity_type: "proposal", entity_id: "proposal-1",
          occurred_at: "2026-12-24T10:30:00.000Z",
          safe_summary: "Owner approved proposal; api_key=secret-value",
        }], rowCount: 1 };
        if (sql.includes("FROM forecasts")) return { rows: [], rowCount: 0 };
        if (sql.includes("FROM actual_results")) return { rows: [], rowCount: 0 };
        if (sql.includes("FROM business_cycle_runs")) return { rows: [{
          id: "run-1", tenant_id: "tenant-a", state: "simulated",
          generated_at: "2026-12-24T08:00:00.000Z", completed_at: "2026-12-24T08:01:00.000Z",
          proposal_id: null, selected_candidate_id: "seo-growth", event_count: 3,
        }], rowCount: 1 };
        if (sql.includes("FROM business_opportunities")) return { rows: [{
          id: "opportunity-1", tenant_id: "tenant-a", title: "Improve qualified enquiries",
          detected_at: "2026-12-20T10:00:00.000Z", status: "observed",
          assessment: { impact: 80, confidence: 70 },
        }], rowCount: 1 };
        throw new Error("Unexpected query");
      }),
    } as unknown as SqlConnection;
    const context = {
      tenantId: "tenant-a", actor: { type: "owner", id: "owner-a" },
      correlationId: "corr-1", now: "2026-12-24T11:00:00.000Z",
    } as TenantContext;

    const result = await new PostgresOwnerConsoleReader(connection).read(context);

    expect(result.tenantId).toBe("tenant-a");
    expect(result.opportunities[0]).toMatchObject({
      id: "opportunity-1", impact: 0.8, confidence: 0.7, status: "open",
    });
    expect(result.proposals[0]).toMatchObject({
      id: "proposal-1", status: "awaiting_approval",
      estimatedCostMinor: 15000, currency: "RUB",
    });
    expect(result.executions[0].safeSummary).toContain("verification_timeout");
    expect(result.integrations[0].status).toBe("reauthorization_required");
    expect(result.budgets[0]).toMatchObject({
      limitMinor: 100000, spentMinor: 20000, committedMinor: 10000,
    });
    expect(result.alerts).toHaveLength(2);
    expect(result.cycleRuns?.[0]).toMatchObject({ id: "run-1", state: "simulated", eventCount: 3 });
    expect(result.auditEvents?.[0].eventType).toBe("proposal.reviewed");
    const overview = buildOwnerConsoleOverview(result);
    expect(overview.recentAuditEvents[0].safeSummary).toContain("api_key=[REDACTED]");
    expect(overview.recentAuditEvents[0].safeSummary).not.toContain("secret-value");
    expect(calls).toHaveLength(9);
    expect(result.forecastLearning).toMatchObject({ evaluatedCount: 0, meanAbsoluteError: null, excludedLegacyForecasts: 0 });
    for (const call of calls) {
      expect(call.sql).toContain("tenant_id = $1");
      expect(call.values?.[0]).toBe("tenant-a");
    }
  });

  it("does not infer an estimate when a proposal has multiple scenarios", async () => {
    const connection = {
      query: vi.fn(async (sql: string) => ({
        rows: sql.includes("FROM proposals") ? [{
          id: "p", tenant_id: "tenant-a", title: "Compare scenarios",
          status: "draft", created_at: "2026-12-24T10:00:00.000Z",
          scenarios: [
            { estimatedCost: { amountMinor: 1000, currency: "RUB" } },
            { estimatedCost: { amountMinor: 2000, currency: "RUB" } },
          ],
        }] : [],
        rowCount: 0,
      })),
    } as unknown as SqlConnection;
    const context = {
      tenantId: "tenant-a", actor: { type: "owner" }, correlationId: "corr-2",
      now: "2026-12-24T11:00:00.000Z",
    } as TenantContext;

    const result = await new PostgresOwnerConsoleReader(connection).read(context);
    expect(result.proposals[0].estimatedCostMinor).toBeUndefined();
    expect(result.proposals[0].currency).toBeUndefined();
  });
  it("loads a tenant-owned cycle detail and ordered event timeline without exposing nested secrets", async () => {
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const connection = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("FROM business_cycle_runs")) return { rows: [{
          id: "run-1", tenant_id: "tenant-a", state: "simulated",
          generated_at: "2026-12-24T08:00:00.000Z", completed_at: "2026-12-24T08:01:00.000Z",
          proposal_id: null, selected_candidate_id: "seo-growth", event_count: 2,
          report: { auditTrail: [{ summary: "api_key=private-value" }], nested: { note: "Bearer hidden-value" }, executionBoundary: "simulation_only_real_actions_require_central_dispatcher" },
        }], rowCount: 1 };
        if (sql.includes("FROM business_cycle_run_events")) return { rows: [
          { id: "event-1", tenant_id: "tenant-a", run_id: "run-1", sequence: 1, event: "cycle.started", entity_id: "tenant-a", safe_summary: "Started", occurred_at: "2026-12-24T08:00:00.000Z" },
          { id: "event-2", tenant_id: "tenant-a", run_id: "run-1", sequence: 2, event: "cycle.completed", entity_id: "seo-growth", safe_summary: "Simulated only", occurred_at: "2026-12-24T08:01:00.000Z" },
        ], rowCount: 2 };
        throw new Error("Unexpected query");
      }),
    } as unknown as SqlConnection;
    const context = {
      tenantId: "tenant-a", actor: { type: "owner" }, correlationId: "corr-detail",
      now: "2026-12-24T08:02:00.000Z",
    } as TenantContext;
    const detail = await new PostgresOwnerConsoleReader(connection).readCycleRun(context, "run-1");
    expect(detail?.events.map(event => event.sequence)).toEqual([1, 2]);
    expect(detail?.report.auditTrail).toEqual([{ summary: "api_key=[REDACTED]" }]);
    expect(JSON.stringify(detail?.report)).not.toContain("private-value");
    expect(JSON.stringify(detail?.report)).not.toContain("hidden-value");
    expect(calls.every(call => call.values?.[0] === "tenant-a" && call.sql.includes("tenant_id = $1"))).toBe(true);
  });

  it("returns no cycle detail for a run outside the tenant boundary", async () => {
    const connection = {
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    } as unknown as SqlConnection;
    const context = {
      tenantId: "tenant-a", actor: { type: "owner" }, correlationId: "corr-missing",
      now: "2026-12-24T08:02:00.000Z",
    } as TenantContext;
    const detail = await new PostgresOwnerConsoleReader(connection).readCycleRun(context, "foreign-run");
    expect(detail).toBeNull();
    expect(connection.query).toHaveBeenCalledTimes(1);
  });

});
