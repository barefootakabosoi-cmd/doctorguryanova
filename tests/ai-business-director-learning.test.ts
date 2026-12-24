import { describe, expect, it } from "vitest";
import { evaluateForecasts, type ForecastRecord, type ForecastObservation } from "../packages/ai-business-director-learning/src";

const forecast: ForecastRecord = {
  tenantId: "t1", id: "f1", metricKey: "weekly_leads", unit: "leads",
  predictedValue: 12, lowerBound: 9, upperBound: 15, confidence: 0.8,
  issuedAt: "2026-12-01T00:00:00.000Z", horizonEndsAt: "2026-12-08T00:00:00.000Z",
  evidenceReferences: ["analytics:week-48"], assumptions: ["traffic remains stable"],
};
const observation: ForecastObservation = {
  tenantId: "t1", forecastId: "f1", metricKey: "weekly_leads", unit: "leads",
  actualValue: 10, observedAt: "2026-12-09T00:00:00.000Z", sourceReference: "analytics:week-49",
};

describe("forecast learning", () => {
  it("evaluates forecast error and prediction interval coverage", () => {
    const report = evaluateForecasts("t1", [forecast], [observation], "2026-12-10T00:00:00.000Z");
    expect(report.evaluatedCount).toBe(1);
    expect(report.meanAbsoluteError).toBe(2);
    expect(report.meanAbsolutePercentageError).toBe(0.2);
    expect(report.intervalCoverage).toBe(1);
    expect(report.confidenceBuckets.find(x => x.range === "0.7-0.84")?.count).toBe(1);
  });

  it("does not fabricate metrics when there are no observations", () => {
    const report = evaluateForecasts("t1", [forecast], [], "2026-12-10T00:00:00.000Z");
    expect(report.meanAbsoluteError).toBeNull();
    expect(report.meanAbsolutePercentageError).toBeNull();
    expect(report.intervalCoverage).toBeNull();
    expect(report.limitations[0]).toMatch(/No completed forecast/);
  });

  it("rejects cross-tenant inputs and duplicate observations", () => {
    expect(() => evaluateForecasts("t1", [{ ...forecast, tenantId: "t2" }], [], "2026-12-10T00:00:00.000Z")).toThrow(/Cross-tenant/);
    expect(() => evaluateForecasts("t1", [forecast], [observation, observation], "2026-12-10T00:00:00.000Z")).toThrow(/one canonical observation/);
  });

  it("rejects mismatched metrics, premature observations and malformed forecast intervals", () => {
    expect(() => evaluateForecasts("t1", [forecast], [{ ...observation, metricKey: "revenue" }], "2026-12-10T00:00:00.000Z")).toThrow(/metric or unit/);
    expect(() => evaluateForecasts("t1", [forecast], [{ ...observation, observedAt: "2026-12-07T00:00:00.000Z" }], "2026-12-10T00:00:00.000Z")).toThrow(/after the forecast horizon/);
    expect(() => evaluateForecasts("t1", [{ ...forecast, lowerBound: 20 }], [], "2026-12-10T00:00:00.000Z")).toThrow(/Prediction interval/);
  });

  it("excludes zero actuals from MAPE instead of dividing by zero", () => {
    const report = evaluateForecasts("t1", [forecast], [{ ...observation, actualValue: 0 }], "2026-12-10T00:00:00.000Z");
    expect(report.meanAbsoluteError).toBe(12);
    expect(report.meanAbsolutePercentageError).toBeNull();
    expect(report.limitations.some(x => x.includes("zero"))).toBe(true);
  });
});
