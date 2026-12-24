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
    expect(result.auditEvents?.[0].eventType).toBe("proposal.reviewed");
    const overview = buildOwnerConsoleOverview(result);
    expect(overview.recentAuditEvents[0].safeSummary).toContain("api_key=[REDACTED]");
    expect(overview.recentAuditEvents[0].safeSummary).not.toContain("secret-value");
    expect(calls).toHaveLength(8);
    expect(result.forecastLearning).toMatchObject({ evaluatedCount: 0, meanAbsoluteError: null, excludedLegacyForecasts: 0 });
    for (const call of calls) {
      expect(call.sql).toContain("tenant_id = $1");
      expect(call.values).toEqual(["tenant-a"]);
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
});
