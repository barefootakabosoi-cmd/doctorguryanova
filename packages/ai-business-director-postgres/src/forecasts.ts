import type { ForecastObservation, ForecastRecord, TenantContext } from "../../ai-business-director-core/src/ports";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;
function textValue(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Database returned invalid ${field}.`);
  return value;
}
function numeric(value: unknown, field: string): number {
  const result = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(result)) throw new Error(`Database returned invalid ${field}.`);
  return result;
}
function jsonArray<T>(value: unknown, field: string): T[] {
  const result = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!Array.isArray(result)) throw new Error(`Database returned invalid ${field}.`);
  return result as T[];
}
function timestamp(value: unknown, field: string): string {
  const result = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(result.getTime())) throw new Error(`Database returned invalid ${field}.`);
  return result.toISOString();
}
function uuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

/** Durable forecast and actual-result adapter. Construct only inside TenantUnitOfWork. */
export class PostgresForecastRepository {
  constructor(private readonly connection: SqlConnection) {}

  async create(context: TenantContext, forecast: ForecastRecord): Promise<void> {
    if (forecast.tenantId !== context.tenantId) throw new Error("Cross-tenant forecast rejected.");
    if (!uuid(forecast.id) || !forecast.metricKey.trim() || !forecast.unit.trim()) throw new Error("Forecast identity, metric and unit are required.");
    if (!Number.isFinite(forecast.predictedValue) || !Number.isFinite(forecast.confidence) || forecast.confidence < 0 || forecast.confidence > 1) throw new Error("Forecast value and confidence are invalid.");
    if (forecast.lowerBound !== undefined && !Number.isFinite(forecast.lowerBound)) throw new Error("Forecast lower bound is invalid.");
    if (forecast.upperBound !== undefined && !Number.isFinite(forecast.upperBound)) throw new Error("Forecast upper bound is invalid.");
    if (forecast.lowerBound !== undefined && forecast.upperBound !== undefined && forecast.lowerBound > forecast.upperBound) throw new Error("Forecast interval is inverted.");
    const issued = Date.parse(forecast.issuedAt);
    const horizon = Date.parse(forecast.horizonEndsAt);
    if (!Number.isFinite(issued) || !Number.isFinite(horizon) || horizon <= issued) throw new Error("Forecast horizon is invalid.");
    if (forecast.evidenceReferences.length === 0 || forecast.evidenceReferences.some(x => !x.trim()) || forecast.assumptions.length === 0 || forecast.assumptions.some(x => !x.trim())) throw new Error("Forecasts require evidence and explicit assumptions.");

    await this.connection.query(
      `INSERT INTO forecasts
       (id, tenant_id, metric_key, baseline, low_estimate, expected_estimate,
        high_estimate, unit, confidence, assumptions, issued_at, horizon_ends_at,
        evidence_references)
       VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9::jsonb,$10,$11,$12::jsonb)`,
      [
        forecast.id, context.tenantId, forecast.metricKey,
        forecast.lowerBound ?? null, forecast.predictedValue, forecast.upperBound ?? null,
        forecast.unit, forecast.confidence, JSON.stringify(forecast.assumptions),
        forecast.issuedAt, forecast.horizonEndsAt, JSON.stringify(forecast.evidenceReferences),
      ],
    );
  }

  async recordObservation(context: TenantContext, observation: ForecastObservation): Promise<void> {
    if (observation.tenantId !== context.tenantId) throw new Error("Cross-tenant forecast observation rejected.");
    if (!Number.isFinite(observation.actualValue) || !observation.metricKey.trim() ||
        !observation.unit.trim() || !observation.sourceReference.trim()) {
      throw new Error("Forecast observation fields are invalid.");
    }
    const observed = Date.parse(observation.observedAt);
    const now = Date.parse(context.now);
    if (!Number.isFinite(observed) || !Number.isFinite(now) || observed > now) throw new Error("Observation cannot be in the future.");

    const result = await this.connection.query(
      `INSERT INTO actual_results (tenant_id, forecast_id, metric_key, actual_value, unit, measured_at, source_reference)
       SELECT f.tenant_id, f.id, f.metric_key, $5, f.unit, $6, $7
       FROM forecasts f
       WHERE f.tenant_id = $1 AND f.id = $2 AND f.metric_key = $3 AND f.unit = $4
         AND f.horizon_ends_at <= $6
         AND NOT EXISTS (
           SELECT 1 FROM actual_results ar
           WHERE ar.tenant_id = f.tenant_id AND ar.forecast_id = f.id
         )
       RETURNING id`,
      [
        context.tenantId, observation.forecastId, observation.metricKey,
        observation.unit, observation.actualValue, observation.observedAt,
        observation.sourceReference,
      ],
    );
    if (result.rowCount !== 1) throw new Error("Observation does not match an eligible forecast or an actual result already exists.");
  }

  async loadEvaluationInputs(
    context: TenantContext,
    evaluatedAt: string,
  ): Promise<{ forecasts: ForecastRecord[]; observations: ForecastObservation[]; excludedLegacyForecasts: number }> {
    if (!Number.isFinite(Date.parse(evaluatedAt)) || Date.parse(evaluatedAt) > Date.parse(context.now)) {
      throw new Error("Evaluation time must be valid and cannot be in the future.");
    }
    const [forecastRows, actualRows] = await Promise.all([
      this.connection.query<Row>(
        `SELECT id, tenant_id, metric_key, expected_estimate, low_estimate,
                high_estimate, unit, confidence, issued_at, horizon_ends_at,
                evidence_references, assumptions
         FROM forecasts
         WHERE tenant_id = $1 AND horizon_ends_at <= $2
         ORDER BY horizon_ends_at, id`,
        [context.tenantId, evaluatedAt],
      ),
      this.connection.query<Row>(
        `SELECT ar.tenant_id, ar.forecast_id, ar.metric_key, ar.actual_value,
                ar.unit, ar.measured_at, ar.source_reference
         FROM actual_results ar
         JOIN forecasts f ON f.tenant_id = ar.tenant_id AND f.id = ar.forecast_id
         WHERE ar.tenant_id = $1 AND f.horizon_ends_at <= $2
         ORDER BY ar.measured_at, ar.id`,
        [context.tenantId, evaluatedAt],
      ),
    ]);

    const forecasts: ForecastRecord[] = [];
    let excludedLegacyForecasts = 0;
    for (const row of forecastRows.rows) {
      const evidenceReferences = jsonArray<string>(row.evidence_references, "forecast evidence references");
      const assumptions = jsonArray<string>(row.assumptions, "forecast assumptions");
      if (evidenceReferences.length === 0 || assumptions.length === 0 ||
          row.expected_estimate === null || row.expected_estimate === undefined) {
        excludedLegacyForecasts++;
        continue;
      }
      forecasts.push({
        id: textValue(row.id, "forecast ID"),
        tenantId: textValue(row.tenant_id, "forecast tenant") as ForecastRecord["tenantId"],
        metricKey: textValue(row.metric_key, "forecast metric"),
        unit: textValue(row.unit, "forecast unit"),
        predictedValue: numeric(row.expected_estimate, "forecast expected value"),
        ...(row.low_estimate !== null && row.low_estimate !== undefined ? { lowerBound: numeric(row.low_estimate, "forecast lower bound") } : {}),
        ...(row.high_estimate !== null && row.high_estimate !== undefined ? { upperBound: numeric(row.high_estimate, "forecast upper bound") } : {}),
        confidence: numeric(row.confidence, "forecast confidence"),
        issuedAt: timestamp(row.issued_at, "forecast issued_at"),
        horizonEndsAt: timestamp(row.horizon_ends_at, "forecast horizon"),
        evidenceReferences,
        assumptions,
      });
    }
    const eligibleIds = new Set(forecasts.map(x => x.id));
    const observations: ForecastObservation[] = actualRows.rows.flatMap(row => {
      const forecastId = textValue(row.forecast_id, "actual forecast ID");
      if (!eligibleIds.has(forecastId)) return [];
      return [{
        tenantId: textValue(row.tenant_id, "actual tenant") as ForecastObservation["tenantId"],
        forecastId,
        metricKey: textValue(row.metric_key, "actual metric"),
        unit: textValue(row.unit, "actual unit"),
        actualValue: numeric(row.actual_value, "actual value"),
        observedAt: timestamp(row.measured_at, "actual measured_at"),
        sourceReference: textValue(row.source_reference, "actual source reference"),
      }];
    });
    return { forecasts, observations, excludedLegacyForecasts };
  }
}
