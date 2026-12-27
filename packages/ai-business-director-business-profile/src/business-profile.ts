import type { Money, TenantId } from "../../ai-business-director-core/src/contracts";

export type BusinessModel = "services" | "subscription" | "ecommerce" | "retail" | "restaurant" | "marketplace" | "events" | "education" | "hospitality" | "other";
export type FactConfidence = "verified" | "owner_provided" | "observed" | "estimated";
export interface FactProvenance { source: string; observedAt: string; confidence: FactConfidence; validUntil?: string; }
export interface BusinessLocation { id: string; name: string; timezone: string; countryCode: string; addressLabel?: string; }
export interface BusinessOffering {
  id: string; name: string; kind: "product" | "service" | "ticket" | "subscription" | "other";
  status: "active" | "draft" | "inactive"; price?: Money;
  /** Missing unit cost is unknown, never zero. */
  unitCost?: Money; category?: string; salesChannelIds: string[];
}
export interface BusinessMetricDefinition { key: string; name: string; unit: string; direction: "higher_is_better" | "lower_is_better" | "neutral"; methodology?: string; }
export interface BusinessMetricObservation { key: string; value: number; periodStart: string; periodEnd: string; provenance: FactProvenance; }
export interface BusinessGoal { id: string; metricKey: string; target: number; targetDate: string; priority: number; rationale: string; }
export interface BusinessConstraint { id: string; category: "legal" | "regulatory" | "budget" | "capacity" | "brand" | "owner_policy" | "other"; description: string; severity: "hard" | "soft"; provenance: FactProvenance; }
export interface BusinessEconomics {
  periodStart: string;
  periodEnd: string;
  currency: string;
  monthlyRevenueMinor: number;
  variableCostsMinor: number;
  fixedCostsMinor: number;
  marketingCostsMinor: number;
  newCustomers: number;
  updatedAt: string;
  source: "owner_provided";
}

export interface BusinessProfile {
  schemaVersion: 1; tenantId: TenantId; profileVersion: number; updatedAt: string;
  identity: { legalOrTradingName: string; publicName?: string; industry: string; businessModel: BusinessModel; websiteUrls: string[]; locations: BusinessLocation[]; };
  commercial: { currency: string; offerings: BusinessOffering[]; salesChannelIds: string[]; customerSegments: Array<{ id: string; name: string; description?: string }>; };
  measurement: { metricDefinitions: BusinessMetricDefinition[]; observations: BusinessMetricObservation[]; };
  /** Owner-entered aggregate economics; never contains customer or patient records. */
  economics?: BusinessEconomics;
  goals: BusinessGoal[]; constraints: BusinessConstraint[];
  /** A fact not supplied here is unknown, not zero or false. */
  completeness: { knownUnknowns: string[]; lastReviewedAt: string; };
}
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(T.*Z)?$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && (value.length !== 10 || parsed.toISOString().slice(0, 10) === value);
}
function validateProvenance(p: FactProvenance, label: string): void {
  if (!p.source.trim() || !validDate(p.observedAt)) throw new Error(label + " requires a source and valid observation date.");
  if (p.validUntil && (!validDate(p.validUntil) || p.validUntil < p.observedAt)) throw new Error(label + " has an invalid validity window.");
}
function validateMoney(m: Money | undefined, label: string): void {
  if (m && (!Number.isSafeInteger(m.amountMinor) || m.amountMinor < 0 || !/^[A-Z]{3}$/.test(m.currency))) throw new Error(label + " must use a non-negative integer amount and ISO currency code.");
}
export function validateBusinessProfile(profile: BusinessProfile): BusinessProfile {
  if (profile.schemaVersion !== 1 || !profile.tenantId || !Number.isSafeInteger(profile.profileVersion) || profile.profileVersion < 1) throw new Error("Business profile identity or schema version is invalid.");
  if (!validDate(profile.updatedAt) || !validDate(profile.completeness.lastReviewedAt)) throw new Error("Business profile timestamps must be valid ISO dates.");
  if (!profile.identity.legalOrTradingName.trim() || !profile.identity.industry.trim() || !profile.identity.businessModel) throw new Error("Business identity requires a name, industry and business model.");
  if (!/^[A-Z]{3}$/.test(profile.commercial.currency)) throw new Error("Business reporting currency must be an ISO 4217 code.");
  const unique = (values: string[], label: string) => {
    const normalized = values.map((value) => value.trim());
    if (normalized.some((value) => !value) || new Set(normalized).size !== normalized.length) throw new Error(label + " must contain unique, non-empty values.");
  };
  unique(profile.identity.locations.map((x) => x.id), "Location IDs");
  unique(profile.commercial.offerings.map((x) => x.id), "Offering IDs");
  unique(profile.measurement.metricDefinitions.map((x) => x.key), "Metric keys");
  unique(profile.goals.map((x) => x.id), "Goal IDs");
  unique(profile.constraints.map((x) => x.id), "Constraint IDs");
  unique(profile.commercial.salesChannelIds, "Sales channel IDs");
  if (profile.economics) {
    const e = profile.economics;
    if (!validDate(e.periodStart) || !validDate(e.periodEnd) || e.periodStart > e.periodEnd ||
        !validDate(e.updatedAt) || e.source !== "owner_provided" || e.currency !== profile.commercial.currency ||
        ![e.monthlyRevenueMinor, e.variableCostsMinor, e.fixedCostsMinor, e.marketingCostsMinor, e.newCustomers]
          .every(value => Number.isSafeInteger(value) && value >= 0) ||
        !Number.isSafeInteger(e.variableCostsMinor + e.fixedCostsMinor + e.marketingCostsMinor) ||
        !Number.isSafeInteger(e.monthlyRevenueMinor - e.variableCostsMinor - e.fixedCostsMinor - e.marketingCostsMinor)) {
      throw new Error("Business economics must contain valid owner-provided aggregate values in the business currency.");
    }
  }
  const metricKeys = new Set(profile.measurement.metricDefinitions.map((x) => x.key));
  for (const offering of profile.commercial.offerings) {
    validateMoney(offering.price, "Offering price"); validateMoney(offering.unitCost, "Offering unit cost");
    if (offering.price && offering.price.currency !== profile.commercial.currency) throw new Error("Offering price currency must match the business reporting currency.");
    if (offering.unitCost && offering.unitCost.currency !== profile.commercial.currency) throw new Error("Offering unit-cost currency must match the business reporting currency.");
  }
  for (const observation of profile.measurement.observations) {
    if (!metricKeys.has(observation.key) || !Number.isFinite(observation.value)) throw new Error("Metric observation references an unknown metric or non-finite value.");
    if (!validDate(observation.periodStart) || !validDate(observation.periodEnd) || observation.periodStart > observation.periodEnd) throw new Error("Metric observation period is invalid.");
    validateProvenance(observation.provenance, "Metric observation");
  }
  for (const goal of profile.goals) {
    if (!metricKeys.has(goal.metricKey) || !Number.isFinite(goal.target) || !Number.isFinite(goal.priority) || goal.priority < 0 || !validDate(goal.targetDate) || !goal.rationale.trim()) throw new Error("Business goal is invalid or references an unknown metric.");
  }
  for (const constraint of profile.constraints) validateProvenance(constraint.provenance, "Business constraint");
  for (const unknown of profile.completeness.knownUnknowns) if (!unknown.trim()) throw new Error("Known unknowns must be non-empty descriptions.");
  return profile;
}
export function calculateBusinessEconomics(economics: BusinessEconomics) {
  const contributionMinor = economics.monthlyRevenueMinor - economics.variableCostsMinor;
  const operatingProfitMinor = contributionMinor - economics.fixedCostsMinor - economics.marketingCostsMinor;
  const contributionMargin = economics.monthlyRevenueMinor > 0
    ? contributionMinor / economics.monthlyRevenueMinor : null;
  const operatingMargin = economics.monthlyRevenueMinor > 0
    ? operatingProfitMinor / economics.monthlyRevenueMinor : null;
  const fixedAndMarketingMinor = economics.fixedCostsMinor + economics.marketingCostsMinor;
  const breakEvenRevenueMinor = contributionMargin !== null && contributionMargin > 0
    ? Math.ceil(fixedAndMarketingMinor / contributionMargin) : null;
  const customerAcquisitionCostMinor = economics.newCustomers > 0
    ? economics.marketingCostsMinor / economics.newCustomers : null;
  return { contributionMinor, operatingProfitMinor, contributionMargin, operatingMargin, breakEvenRevenueMinor, customerAcquisitionCostMinor };
}

export function getCurrentMetricObservation(profile: BusinessProfile, metricKey: string, asOf: string): BusinessMetricObservation | undefined {
  if (!validDate(asOf)) throw new Error("Metric lookup date is invalid.");
  return profile.measurement.observations.filter((x) => x.key === metricKey && x.periodEnd <= asOf && (!x.provenance.validUntil || x.provenance.validUntil >= asOf))
    .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || b.provenance.observedAt.localeCompare(a.provenance.observedAt))[0];
}
