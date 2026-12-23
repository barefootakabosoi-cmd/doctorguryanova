import { describe, expect, it } from "vitest";
import { buildDiscoveryPlan } from "../packages/ai-business-director-discovery/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { BusinessProfile } from "../packages/ai-business-director-business-profile/src/business-profile";
import { eventsTicketingDomainPack } from "../packages/ai-business-director-domain-packs/src";

const tenantId = "tenant-a" as TenantId;
const profile: BusinessProfile = {
  schemaVersion: 1, tenantId, profileVersion: 1, updatedAt: "2026-12-24T00:00:00Z",
  identity: { legalOrTradingName: "Example Events", industry: "events", businessModel: "events", websiteUrls: [], locations: [] },
  commercial: { currency: "EUR", offerings: [], salesChannelIds: [], customerSegments: [] },
  measurement: { metricDefinitions: [], observations: [] }, goals: [],
  constraints: [], completeness: { knownUnknowns: [], lastReviewedAt: "2026-12-24T00:00:00Z" },
};
const generatedAt = "2026-12-24T01:00:00Z";
const sources = [
  { provider: "ticketing-demo", capability: "ticketing.sales.read", inputKeys: ["confirmed_ticket_count", "cancellation_and_refund_policy", "net_ticket_sales", "period_days", "refunded_tickets", "paid_tickets", "cohort_period"], requiredScopes: ["sales:read"], maxAgeHours: 24 },
  { provider: "ticketing-demo", capability: "ticketing.inventory.read", inputKeys: ["saleable_inventory"], requiredScopes: ["inventory:read"], maxAgeHours: 12 },
];

describe("business discovery planner", () => {
  it("plans all domain metrics and marks unconnected source inputs missing", () => {
    const plan = buildDiscoveryPlan({ tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [], observations: [], ownerGrantedReadCapabilities: [] });
    expect(plan.coverage.totalInputs).toBeGreaterThan(0);
    expect(plan.coverage.missing).toBeGreaterThan(0);
    expect(plan.inputs.find((item) => item.inputKey === "saleable_inventory")?.status).toBe("missing");
  });

  it("marks data available only with connection, owner grant, scopes and fresh observation", () => {
    const plan = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ tenantId, integrationId: "int-1", provider: "ticketing-demo", status: "connected", grantedScopes: ["sales:read"], capabilities: ["ticketing.sales.read"] }],
      observations: [{ tenantId, inputKey: "confirmed_ticket_count", provider: "ticketing-demo", observedAt: "2026-12-24T00:30:00Z" }],
      ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(plan.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("available");
    expect(plan.inputs.find((item) => item.inputKey === "cancellation_and_refund_policy")?.status).toBe("missing");
  });

  it("distinguishes stale observations and missing owner permission", () => {
    const baseConnection = { tenantId, integrationId: "int-1", provider: "ticketing-demo", status: "connected" as const, grantedScopes: ["sales:read"], capabilities: ["ticketing.sales.read"] };
    const stale = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [baseConnection],
      observations: [{ tenantId, inputKey: "confirmed_ticket_count", provider: "ticketing-demo", observedAt: "2026-12-20T00:00:00Z" }],
      ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(stale.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("stale");
    const blocked = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources, connections: [baseConnection],
      observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["tickets_sold"],
    });
    expect(blocked.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("blocked_by_permission");
    const providerCapabilityMissing = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ ...baseConnection, capabilities: [] }],
      observations: [], ownerGrantedReadCapabilities: ["ticketing.sales.read"], metricKeys: ["tickets_sold"],
    });
    expect(providerCapabilityMissing.inputs.find((item) => item.inputKey === "confirmed_ticket_count")?.status).toBe("blocked_by_permission");
  });

  it("rejects cross-tenant inputs and unknown metrics", () => {
    expect(() => buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [{ tenantId: "tenant-b" as TenantId, integrationId: "int-2", provider: "ticketing-demo", status: "connected", grantedScopes: [], capabilities: [] }],
      observations: [], ownerGrantedReadCapabilities: [],
    })).toThrow(/Cross-tenant/);
    expect(() => buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt, sources,
      connections: [], observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["not-a-metric"],
    })).toThrow(/unknown domain metric/);
  });

  it("does not invent zero values and identifies unsupported inputs", () => {
    const plan = buildDiscoveryPlan({
      tenantId, profile, domainPack: eventsTicketingDomainPack, generatedAt,
      sources: [], connections: [], observations: [], ownerGrantedReadCapabilities: [], metricKeys: ["ticket_revenue"],
    });
    expect(plan.inputs.find((item) => item.inputKey === "recognized_revenue")?.status).toBe("unsupported");
    expect(plan.inputs.find((item) => item.inputKey === "recognized_revenue")).not.toHaveProperty("value");
  });
});
