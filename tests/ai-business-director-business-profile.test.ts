import { describe, expect, it } from "vitest";
import { getCurrentMetricObservation, validateBusinessProfile, type BusinessProfile } from "../packages/ai-business-director-business-profile/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
const tenantId = "profile-tenant" as TenantId;
const profile = (overrides: Partial<BusinessProfile> = {}): BusinessProfile => ({
  schemaVersion: 1, tenantId, profileVersion: 1, updatedAt: "2026-12-24T10:00:00Z",
  identity: { legalOrTradingName: "Example Studio", publicName: "Studio", industry: "creative services", businessModel: "services", websiteUrls: ["https://example.test"], locations: [] },
  commercial: { currency: "RUB", offerings: [{ id: "consult", name: "Consultation", kind: "service", status: "active", price: { amountMinor: 350000, currency: "RUB" as never }, salesChannelIds: ["website"] }], salesChannelIds: ["website"], customerSegments: [] },
  measurement: { metricDefinitions: [{ key: "qualified_leads", name: "Qualified leads", unit: "leads/month", direction: "higher_is_better" }], observations: [{ key: "qualified_leads", value: 12, periodStart: "2026-11-01", periodEnd: "2026-11-30", provenance: { source: "owner", observedAt: "2026-12-01", confidence: "owner_provided" } }] },
  goals: [{ id: "goal-1", metricKey: "qualified_leads", target: 20, targetDate: "2027-03-01", priority: 1, rationale: "Increase qualified demand" }],
  constraints: [], completeness: { knownUnknowns: ["Unit economics not yet supplied"], lastReviewedAt: "2026-12-24" }, ...overrides,
});
describe("Business Profile", () => {
  it("validates a tenant-scoped profile and preserves explicit unknowns", () => { const value = profile(); expect(validateBusinessProfile(value)).toBe(value); expect(value.completeness.knownUnknowns).toContain("Unit economics not yet supplied"); });
  it("rejects duplicate IDs, unknown metric references and currency mismatch", () => {
    const value = profile();
    expect(() => validateBusinessProfile({ ...value, commercial: { ...value.commercial, salesChannelIds: ["web", "web"] } })).toThrow(/unique/);
    expect(() => validateBusinessProfile({ ...value, goals: [{ ...value.goals[0], metricKey: "revenue" }] })).toThrow(/unknown metric/);
    expect(() => validateBusinessProfile({ ...value, commercial: { ...value.commercial, offerings: [{ ...value.commercial.offerings[0], price: { amountMinor: 100, currency: "EUR" as never } }] } })).toThrow(/currency/);
  });
  it("rejects impossible dates and non-finite metric values", () => {
    const value = profile();
    expect(() => validateBusinessProfile({ ...value, updatedAt: "2026-02-31" })).toThrow(/timestamps/);
    expect(() => validateBusinessProfile({ ...value, measurement: { ...value.measurement, observations: [{ ...value.measurement.observations[0], value: Number.NaN }] } })).toThrow(/non-finite/);
  });
  it("returns latest non-expired observation and never treats missing data as zero", () => {
    const value = profile();
    expect(getCurrentMetricObservation(value, "qualified_leads", "2026-12-24")?.value).toBe(12);
    expect(getCurrentMetricObservation(value, "revenue", "2026-12-24")).toBeUndefined();
  });
});
