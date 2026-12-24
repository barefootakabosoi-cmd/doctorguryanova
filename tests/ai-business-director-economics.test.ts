import { describe, expect, it } from "vitest";
import { calculateBusinessEconomics } from "../packages/ai-business-director-economics/src";

const rub = (amountMinor: number) => ({ amountMinor, currency: "RUB" });

describe("business economics", () => {
  it("calculates gross profit, margins, ROAS, CAC and incremental net impact", () => {
    const report = calculateBusinessEconomics({
      revenue: rub(100000), costOfGoods: rub(40000), operatingCosts: rub(20000),
      advertisingSpend: rub(10000), attributedRevenue: rub(100000), newCustomers: 5, attributableConversions: 4,
      expectedIncrementalRevenue: rub(30000), expectedIncrementalCosts: rub(12000),
    });
    const value = (key: string) => report.metrics.find(x => x.key === key);
    expect(value("gross_profit")?.value).toBe(60000);
    expect(value("gross_margin")?.value).toBe(0.6);
    expect(value("net_operating_result")?.value).toBe(40000);
    expect(value("roas")?.value).toBe(10);
    expect(value("cac")?.value).toBe(2000);
    expect(value("cost_per_conversion")?.value).toBe(2500);
    expect(value("incremental_net_impact")?.value).toBe(18000);
  });

  it("does not turn missing inputs or zero denominators into fabricated values", () => {
    const report = calculateBusinessEconomics({ revenue: rub(1000), advertisingSpend: rub(0), attributedRevenue: rub(500), newCustomers: 0 });
    expect(report.metrics.find(x => x.key === "gross_profit")?.available).toBe(false);
    expect(report.metrics.find(x => x.key === "roas")?.value).toBeNull();
    expect(report.metrics.find(x => x.key === "cac")?.value).toBeNull();
  });

  it("rejects floating-point money and mixed currencies", () => {
    expect(() => calculateBusinessEconomics({ revenue: rub(10.5) })).toThrow(/safe integer/);
    expect(() => calculateBusinessEconomics({ revenue: rub(100), advertisingSpend: { amountMinor: 20, currency: "EUR" } })).toThrow(/mix currencies/);
  });

  it("rejects negative counts and costs", () => {
    expect(() => calculateBusinessEconomics({ advertisingSpend: rub(-1) })).toThrow(/non-negative/);
    expect(() => calculateBusinessEconomics({ newCustomers: -1 })).toThrow(/newCustomers/);
  });

  it("keeps unavailable metrics explicit when no financial data is supplied", () => {
    const report = calculateBusinessEconomics({});
    expect(report.currency).toBeUndefined();
    expect(report.metrics.every(x => !x.available)).toBe(true);
    expect(report.warnings[0]).toMatch(/No monetary inputs/);
  });
});
