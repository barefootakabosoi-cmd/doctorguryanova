import { describe, expect, it } from "vitest";
import {
  connectorCatalog,
  findConnectorCatalogEntry,
  toDiscoverySourceDefinitions,
  validateConnectorCatalog,
} from "../packages/ai-business-director-discovery/src";

describe("portable connector catalog", () => {
  it("lists planned providers without claiming live adapters or connected accounts", () => {
    for (const provider of ["google-search-console", "yandex-webmaster", "yandex-metrica", "yandex-direct", "intickets", "yandex-afisha", "radario", "timepad", "ticketscloud"]) {
      const entry = findConnectorCatalogEntry(provider);
      expect(entry).toBeDefined();
      expect(entry?.lifecycle).toBe("catalog_only");
      expect(entry?.officialApiRequired).toBe(true);
    }
  });

  it("maps ticketing source inputs and least-privilege read scopes for discovery", () => {
    const definitions = toDiscoverySourceDefinitions(connectorCatalog.filter((entry) => entry.category === "ticketing"));
    expect(definitions.some((item) => item.provider === "timepad" && item.capability === "ticketing.sales.read" && item.inputKeys.includes("confirmed_ticket_count"))).toBe(true);
    expect(definitions.some((item) => item.provider === "timepad" && item.capability === "ticketing.inventory.read" && item.requiredScopes.includes("inventory:read"))).toBe(true);
    expect(definitions.every((item) => !("credentials" in item))).toBe(true);
  });

  it("rejects duplicate providers and unsafe non-read input mappings", () => {
    expect(() => validateConnectorCatalog([connectorCatalog[0], connectorCatalog[0]])).toThrow(/unique/);
    expect(() => validateConnectorCatalog([{
      ...connectorCatalog[0],
      capabilities: [{ key: "seo.page.publish", mode: "publish", inputKeys: ["page_html"], requiredScopes: ["write"], maxAgeHours: 1 }],
    }])).toThrow(/Only read capabilities/);
  });

  it("does not imply a provider adapter is implemented", () => {
    const definitions = toDiscoverySourceDefinitions();
    expect(definitions.length).toBeGreaterThan(0);
    expect(connectorCatalog.every((entry) => entry.lifecycle === "catalog_only")).toBe(true);
  });
});
