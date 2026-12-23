import { describe, expect, it, vi } from "vitest";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { SqlConnection } from "../packages/ai-business-director-postgres/src/sql";
import { PostgresOpportunityRepository } from "../packages/ai-business-director-postgres/src/opportunities";
import { PostgresForecastRepository } from "../packages/ai-business-director-postgres/src/forecasts";
import { PostgresForecastLearningService } from "../packages/ai-business-director-postgres/src/forecast-learning";

const tenant = "tenant-a";
const context = {
  tenantId: tenant, actor: { type: "owner", id: "owner-a" },
  correlationId: "corr-a", now: "2026-12-24T12:00:00.000Z",
} as TenantContext;

describe("PostgresOpportunityRepository", () => {
  const opportunity = {
    id: "550e8400-e29b-41d4-a716-446655440000",
    tenantId: tenant as never,
    category: "growth" as const,
    title: "Improve qualified enquiries",
    description: "Search traffic has impressions but weak conversion.",
    detectedAt: "2026-12-20T10:00:00.000Z",
    status: "observed" as const,
    assessment: { impact: 80, urgency: 60, confidence: 70, effort: 30, reversibility: "easy" as const },
    affectedMetricKeys: ["qualified_enquiries"],
    evidence: [{ source: "search-console", observedAt: "2026-12-20T09:00:00.000Z", summary: "High impressions, low conversion." }],
    assumptions: ["Landing page is the primary bottleneck."],
    risks: ["Traffic attribution may be incomplete."],
    suggestedNextStep: "Review query-to-page mapping.",
  };

  it("persists and lists tenant-owned opportunities", async () => {
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const connection = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        if (sql.includes("SELECT * FROM business_opportunities")) return {
          rows: [{
            ...opportunity, tenant_id: tenant, detected_at: new Date(opportunity.detectedAt),
            review_by: null, assessment: opportunity.assessment,
            affected_metric_keys: opportunity.affectedMetricKeys,
            suggested_next_step: opportunity.suggestedNextStep,
          }], rowCount: 1,
        };
        return { rows: [], rowCount: 1 };
      }),
    } as unknown as SqlConnection;
    const store = new PostgresOpportunityRepository(connection);
    await store.create(context, opportunity);
    const rows = await store.list(context, ["observed"], 20);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(opportunity.id);
    expect(calls[0].sql).toContain("INSERT INTO business_opportunities");
    expect(calls[1].sql).toContain("tenant_id = $1");
    expect(calls[1].values?.[0]).toBe(tenant);
  });

  it("rejects cross-tenant records and illegal lifecycle transitions", async () => {
    const connection = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as SqlConnection;
    const store = new PostgresOpportunityRepository(connection);
    await expect(store.create(context, { ...opportunity, tenantId: "tenant-b" as never })).rejects.toThrow("Cross-tenant");
    await expect(store.transition(context, opportunity.id, ["dismissed"], "validated")).rejects.toThrow("Illegal opportunity lifecycle");
    expect(connection.query).not.toHaveBeenCalled();
  });

  it("uses compare-and-set for legal status transitions", async () => {
    const connection = { query: vi.fn(async () => ({ rows: [], rowCount: 1 })) } as unknown as SqlConnection;
    const store = new PostgresOpportunityRepository(connection);
    await expect(store.transition(context, opportunity.id, ["observed"], "validated")).resolves.toBe(true);
    expect(connection.query).toHaveBeenCalledWith(
      expect.stringContaining("status = ANY($3::text[])"),
      [tenant, opportunity.id, ["observed"], "validated", context.now],
    );
  });
});

describe("PostgresForecastRepository", () => {
  const forecast = {
    id: "550e8400-e29b-41d4-a716-446655440001",
    tenantId: tenant as never,
    metricKey: "qualified_enquiries",
    unit: "count",
    predictedValue: 25,
    lowerBound: 18,
    upperBound: 32,
    confidence: 0.75,
    issuedAt: "2026-12-01T10:00:00.000Z",
    horizonEndsAt: "2026-12-20T10:00:00.000Z",
    evidenceReferences: ["metrica:report-123"],
    assumptions: ["Traffic remains within the observed seasonal range."],
  };

  it("persists forecasts and accepts only a matching post-horizon observation", async () => {
    const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
    const connection = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        return { rows: [], rowCount: 1 };
      }),
    } as unknown as SqlConnection;
    const store = new PostgresForecastRepository(connection);
    await store.create(context, forecast);
    await store.recordObservation(context, {
      tenantId: tenant as never, forecastId: forecast.id, metricKey: forecast.metricKey,
      unit: forecast.unit, actualValue: 22, observedAt: "2026-12-21T10:00:00.000Z",
      sourceReference: "metrica:report-456",
    });
    expect(calls[0].sql).toContain("INSERT INTO forecasts");
    expect(calls[1].sql).toContain("f.horizon_ends_at <= $6");
    expect(calls[1].sql).toContain("NOT EXISTS");
    expect(calls.every(call => call.values?.includes(tenant))).toBe(true);
  });

  it("rejects cross-tenant forecasts and duplicate or premature observations", async () => {
    const connection = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as SqlConnection;
    const store = new PostgresForecastRepository(connection);
    await expect(store.create(context, { ...forecast, tenantId: "tenant-b" as never })).rejects.toThrow("Cross-tenant");
    await expect(store.recordObservation(context, {
      tenantId: tenant as never, forecastId: forecast.id, metricKey: forecast.metricKey,
      unit: forecast.unit, actualValue: 22, observedAt: "2026-12-19T10:00:00.000Z",
      sourceReference: "metrica:report-456",
    })).rejects.toThrow("eligible forecast");
    expect(connection.query).toHaveBeenCalledTimes(1);
    expect(connection.query).toHaveBeenCalledWith(expect.stringContaining("f.horizon_ends_at <= $6"), expect.any(Array));
  });

  it("evaluates persisted forecasts against actuals without rewriting history", async () => {
    const store = {
      loadEvaluationInputs: vi.fn(async () => ({
        forecasts: [{
          id: forecast.id, tenantId: tenant as never, metricKey: forecast.metricKey,
          unit: forecast.unit, predictedValue: 25, lowerBound: 18, upperBound: 32,
          confidence: 0.75, issuedAt: forecast.issuedAt, horizonEndsAt: forecast.horizonEndsAt,
          evidenceReferences: forecast.evidenceReferences, assumptions: forecast.assumptions,
        }],
        observations: [{
          tenantId: tenant as never, forecastId: forecast.id, metricKey: forecast.metricKey,
          unit: forecast.unit, actualValue: 22, observedAt: "2026-12-21T10:00:00.000Z",
          sourceReference: "metrica:report-456",
        }],
        excludedLegacyForecasts: 2,
      })),
    } as unknown as PostgresForecastRepository;
    const result = await new PostgresForecastLearningService(store).evaluate(context);
    expect(result.evaluatedCount).toBe(1);
    expect(result.meanAbsoluteError).toBe(3);
    expect(result.intervalCoverage).toBe(1);
    expect(result.excludedLegacyForecasts).toBe(2);
    expect(store.loadEvaluationInputs).toHaveBeenCalledWith(context, context.now);
  });

  it("loads completed forecasts and observations without crossing tenants", async () => {
    const connection = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("FROM forecasts")) return { rows: [{
          id: forecast.id, tenant_id: tenant, metric_key: forecast.metricKey,
          expected_estimate: 25, low_estimate: 18, high_estimate: 32,
          unit: "count", confidence: 0.75, issued_at: new Date(forecast.issuedAt),
          horizon_ends_at: new Date(forecast.horizonEndsAt),
          evidence_references: forecast.evidenceReferences, assumptions: forecast.assumptions,
        }], rowCount: 1 };
        return { rows: [{
          tenant_id: tenant, forecast_id: forecast.id, metric_key: forecast.metricKey,
          actual_value: 22, unit: "count", measured_at: new Date("2026-12-21T10:00:00.000Z"),
          source_reference: "metrica:report-456",
        }], rowCount: 1 };
      }),
    } as unknown as SqlConnection;
    const result = await new PostgresForecastRepository(connection).loadEvaluationInputs(context, context.now);
    expect(result.forecasts).toHaveLength(1);
    expect(result.observations).toHaveLength(1);
    expect(result.forecasts[0].predictedValue).toBe(25);
    expect(result.observations[0].actualValue).toBe(22);
    expect(result.excludedLegacyForecasts).toBe(0);
  });
});
