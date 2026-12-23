/**
 * Conservative business economics calculations.
 * Money is represented in integer minor units; rates are ratios, not percentages.
 * Missing inputs produce unavailable metrics, never implicit zeroes.
 */
export interface MonetaryValue {
  amountMinor: number;
  currency: string;
}

export interface EconomicInputs {
  revenue?: MonetaryValue;
  costOfGoods?: MonetaryValue;
  operatingCosts?: MonetaryValue;
  advertisingSpend?: MonetaryValue;
  /** Revenue explicitly attributed to advertising using the supplied attribution model. */
  attributedRevenue?: MonetaryValue;
  attributableConversions?: number;
  newCustomers?: number;
  grossProfit?: MonetaryValue;
  expectedIncrementalRevenue?: MonetaryValue;
  expectedIncrementalCosts?: MonetaryValue;
}

export interface EconomicMetric {
  key: string;
  value: number | null;
  unit: "minor_currency" | "ratio" | "currency_per_customer" | "count";
  currency?: string;
  available: boolean;
  reason?: string;
}

export interface EconomicReport {
  currency?: string;
  metrics: EconomicMetric[];
  warnings: string[];
}

function validateMoney(value: MonetaryValue | undefined, key: string): void {
  if (!value) return;
  if (!Number.isSafeInteger(value.amountMinor) || value.amountMinor < 0) throw new Error(`${key} must be a non-negative safe integer in minor units.`);
  if (!/^[A-Z]{3}$/.test(value.currency)) throw new Error(`${key} must use a three-letter currency code.`);
}

function ratioMetric(key: string, numerator: number | undefined, denominator: number | undefined, unit: EconomicMetric["unit"], reason: string): EconomicMetric {
  if (numerator === undefined || denominator === undefined) return { key, value: null, unit, available: false, reason: "Required source metrics are missing." };
  if (denominator === 0) return { key, value: null, unit, available: false, reason };
  return { key, value: numerator / denominator, unit, available: true };
}

export function calculateBusinessEconomics(input: EconomicInputs): EconomicReport {
  const moneyEntries: Array<[string, MonetaryValue | undefined]> = [
    ["revenue", input.revenue], ["costOfGoods", input.costOfGoods],
    ["operatingCosts", input.operatingCosts], ["advertisingSpend", input.advertisingSpend], ["attributedRevenue", input.attributedRevenue],
    ["grossProfit", input.grossProfit], ["expectedIncrementalRevenue", input.expectedIncrementalRevenue],
    ["expectedIncrementalCosts", input.expectedIncrementalCosts],
  ];
  for (const [key, value] of moneyEntries) validateMoney(value, key);
  if (input.attributableConversions !== undefined && (!Number.isSafeInteger(input.attributableConversions) || input.attributableConversions < 0)) throw new Error("attributableConversions must be a non-negative integer.");
  if (input.newCustomers !== undefined && (!Number.isSafeInteger(input.newCustomers) || input.newCustomers < 0)) throw new Error("newCustomers must be a non-negative integer.");

  const currencies = [...new Set(moneyEntries.flatMap(([, value]) => value ? [value.currency] : []))];
  if (currencies.length > 1) throw new Error("Economic inputs cannot mix currencies without an explicit conversion record.");
  const currency = currencies[0];
  const warnings: string[] = [];
  if (!currency) warnings.push("No monetary inputs were supplied; financial metrics are unavailable.");

  const revenue = input.revenue?.amountMinor;
  const cogs = input.costOfGoods?.amountMinor;
  const operating = input.operatingCosts?.amountMinor;
  const adSpend = input.advertisingSpend?.amountMinor;
  const grossProfit = input.grossProfit?.amountMinor ?? (revenue !== undefined && cogs !== undefined ? revenue - cogs : undefined);
  const netOperatingResult = grossProfit !== undefined && operating !== undefined ? grossProfit - operating : undefined;
  const metrics: EconomicMetric[] = [
    {
      key: "gross_profit",
      value: grossProfit ?? null,
      unit: "minor_currency",
      ...(currency ? { currency } : {}),
      available: grossProfit !== undefined,
      ... (grossProfit === undefined ? { reason: "Revenue and cost of goods are required, or provide verified gross profit." } : {}),
    },
    ratioMetric("gross_margin", grossProfit, revenue, "ratio", "Revenue is zero; gross margin is undefined."),
    {
      key: "net_operating_result",
      value: netOperatingResult ?? null,
      unit: "minor_currency",
      ...(currency ? { currency } : {}),
      available: netOperatingResult !== undefined,
      ...(netOperatingResult === undefined ? { reason: "Gross profit and operating costs are required." } : {}),
    },
    ratioMetric("roas", input.attributedRevenue?.amountMinor, adSpend, "ratio", "Advertising spend is zero; ROAS is undefined."),
    ratioMetric("cac", adSpend, input.newCustomers, "currency_per_customer", "New customer count is zero; CAC is undefined."),
    ratioMetric("cost_per_conversion", adSpend, input.attributableConversions, "currency_per_customer", "Attributable conversions are zero; cost per conversion is undefined."),
    {
      key: "incremental_net_impact",
      value: input.expectedIncrementalRevenue && input.expectedIncrementalCosts
        ? input.expectedIncrementalRevenue.amountMinor - input.expectedIncrementalCosts.amountMinor : null,
      unit: "minor_currency",
      ...(currency ? { currency } : {}),
      available: Boolean(input.expectedIncrementalRevenue && input.expectedIncrementalCosts),
      ...(!input.expectedIncrementalRevenue || !input.expectedIncrementalCosts ? { reason: "Both incremental revenue and incremental costs are required." } : {}),
    },
  ];

  if (grossProfit !== undefined && grossProfit < 0) warnings.push("Gross profit is negative; check revenue and cost definitions.");
  if (netOperatingResult !== undefined && netOperatingResult < 0) warnings.push("Operating result is negative.");
  if (adSpend !== undefined && input.attributableConversions === undefined) warnings.push("Attribution data is missing; advertising efficiency cannot be established.");
  return { ...(currency ? { currency } : {}), metrics, warnings };
}
