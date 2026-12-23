/**
 * Tenant-scoped forecast evaluation primitives.
 * This module measures forecast quality; it does not train a model or mutate
 * historical forecasts. Persistence and access control belong to the host.
 */
export interface ForecastRecord {
  tenantId: string;
  id: string;
  metricKey: string;
  unit: string;
  predictedValue: number;
  lowerBound?: number;
  upperBound?: number;
  confidence: number;
  issuedAt: string;
  horizonEndsAt: string;
  evidenceReferences: string[];
  assumptions: string[];
}

export interface ForecastObservation {
  tenantId: string;
  forecastId: string;
  metricKey: string;
  unit: string;
  actualValue: number;
  observedAt: string;
  sourceReference: string;
}

export interface ForecastEvaluation {
  forecastId: string;
  metricKey: string;
  predictedValue: number;
  actualValue: number;
  absoluteError: number;
  absolutePercentageError?: number;
  withinPredictionInterval?: boolean;
  confidence: number;
  evaluatedAt: string;
}

export interface ForecastLearningReport {
  tenantId: string;
  evaluatedCount: number;
  meanAbsoluteError: number | null;
  meanAbsolutePercentageError: number | null;
  intervalCoverage: number | null;
  confidenceBuckets: Array<{
    range: "0-0.49" | "0.5-0.69" | "0.7-0.84" | "0.85-1";
    count: number;
    meanAbsoluteError: number | null;
  }>;
  evaluations: ForecastEvaluation[];
  limitations: string[];
}

function validTime(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);
}

function finite(value: number): boolean {
  return Number.isFinite(value);
}

export function evaluateForecasts(
  tenantId: string,
  forecasts: ForecastRecord[],
  observations: ForecastObservation[],
  evaluatedAt: string,
): ForecastLearningReport {
  if (!tenantId.trim()) throw new Error("Tenant is required.");
  if (!validTime(evaluatedAt)) throw new Error("evaluatedAt must be an ISO timestamp.");

  const forecastById = new Map<string, ForecastRecord>();
  for (const forecast of forecasts) {
    if (forecast.tenantId !== tenantId) throw new Error("Cross-tenant forecast rejected.");
    if (!forecast.id || forecastById.has(forecast.id)) throw new Error("Forecast IDs must be unique and non-empty.");
    if (!forecast.metricKey.trim() || !forecast.unit.trim()) throw new Error("Forecast metric and unit are required.");
    if (!finite(forecast.predictedValue) || !finite(forecast.confidence) || forecast.confidence < 0 || forecast.confidence > 1) {
      throw new Error("Forecast values and confidence must be finite; confidence must be between 0 and 1.");
    }
    if (!validTime(forecast.issuedAt) || !validTime(forecast.horizonEndsAt) || Date.parse(forecast.horizonEndsAt) <= Date.parse(forecast.issuedAt)) {
      throw new Error("Forecast horizon must end after a valid issue timestamp.");
    }
    if ((forecast.lowerBound !== undefined && !finite(forecast.lowerBound)) ||
        (forecast.upperBound !== undefined && !finite(forecast.upperBound)) ||
        (forecast.lowerBound !== undefined && forecast.upperBound !== undefined && forecast.lowerBound > forecast.upperBound)) {
      throw new Error("Prediction interval is invalid.");
    }
    if (forecast.evidenceReferences.length === 0 || forecast.assumptions.length === 0) {
      throw new Error("Forecasts require evidence and explicit assumptions.");
    }
    forecastById.set(forecast.id, forecast);
  }

  const seen = new Set<string>();
  const evaluations: ForecastEvaluation[] = [];
  for (const observation of observations) {
    if (observation.tenantId !== tenantId) throw new Error("Cross-tenant observation rejected.");
    if (seen.has(observation.forecastId)) throw new Error("Only one canonical observation per forecast is accepted.");
    seen.add(observation.forecastId);
    const forecast = forecastById.get(observation.forecastId);
    if (!forecast) throw new Error("Observation references an unknown forecast.");
    if (observation.metricKey !== forecast.metricKey || observation.unit !== forecast.unit) {
      throw new Error("Observation metric or unit does not match forecast.");
    }
    if (!finite(observation.actualValue) || !validTime(observation.observedAt) || !observation.sourceReference.trim()) {
      throw new Error("Observation must have a finite value, timestamp, and source reference.");
    }
    if (Date.parse(observation.observedAt) < Date.parse(forecast.horizonEndsAt) ||
        Date.parse(observation.observedAt) > Date.parse(evaluatedAt)) {
      throw new Error("Observation must be recorded after the forecast horizon and no later than evaluation time.");
    }
    const error = Math.abs(forecast.predictedValue - observation.actualValue);
    evaluations.push({
      forecastId: forecast.id,
      metricKey: forecast.metricKey,
      predictedValue: forecast.predictedValue,
      actualValue: observation.actualValue,
      absoluteError: error,
      ...(observation.actualValue === 0 ? {} : { absolutePercentageError: error / Math.abs(observation.actualValue) }),
      ...(forecast.lowerBound !== undefined && forecast.upperBound !== undefined
        ? { withinPredictionInterval: observation.actualValue >= forecast.lowerBound && observation.actualValue <= forecast.upperBound }
        : {}),
      confidence: forecast.confidence,
      evaluatedAt,
    });
  }

  const mean = (values: number[]): number | null => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
  const buckets: ForecastLearningReport["confidenceBuckets"] = [
    { range: "0-0.49", min: 0, max: 0.5 },
    { range: "0.5-0.69", min: 0.5, max: 0.7 },
    { range: "0.7-0.84", min: 0.7, max: 0.85 },
    { range: "0.85-1", min: 0.85, max: 1.0000001 },
  ].map(bucket => {
    const rows = evaluations.filter(x => x.confidence >= bucket.min && x.confidence < bucket.max);
    return { range: bucket.range as ForecastLearningReport["confidenceBuckets"][number]["range"], count: rows.length, meanAbsoluteError: mean(rows.map(x => x.absoluteError)) };
  });

  const percentageErrors = evaluations.flatMap(x => x.absolutePercentageError === undefined ? [] : [x.absolutePercentageError]);
  const intervalRows = evaluations.filter(x => x.withinPredictionInterval !== undefined);
  const limitations: string[] = [];
  if (evaluations.length === 0) limitations.push("No completed forecast horizons have observations; no accuracy claim can be made.");
  if (percentageErrors.length !== evaluations.length) limitations.push("MAPE excludes observations with an actual value of zero.");
  if (intervalRows.length !== evaluations.length) limitations.push("Interval coverage uses only forecasts with both interval bounds.");
  limitations.push("Historical forecast accuracy is descriptive and does not guarantee future performance.");
  return {
    tenantId,
    evaluatedCount: evaluations.length,
    meanAbsoluteError: mean(evaluations.map(x => x.absoluteError)),
    meanAbsolutePercentageError: mean(percentageErrors),
    intervalCoverage: intervalRows.length ? intervalRows.filter(x => x.withinPredictionInterval).length / intervalRows.length : null,
    confidenceBuckets: buckets,
    evaluations,
    limitations,
  };
}
