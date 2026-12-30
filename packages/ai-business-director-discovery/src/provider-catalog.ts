import type { DiscoverySourceDefinition } from "./discovery-planner";

export type ConnectorCategory = "analytics" | "search" | "advertising" | "restaurant_pos" | "reservations" | "ticketing" | "commerce";
export type ConnectorLifecycle = "catalog_only" | "adapter_available";

export interface ConnectorCapabilityDefinition {
  key: string;
  mode: "read" | "write" | "financial" | "publish" | "admin";
  inputKeys: readonly string[];
  requiredScopes: readonly string[];
  maxAgeHours: number;
}
export interface ConnectorCatalogEntry {
  provider: string;
  displayName: string;
  category: ConnectorCategory;
  lifecycle: ConnectorLifecycle;
  authentication: "oauth2" | "api_key" | "partner_access" | "vendor_managed";
  officialApiRequired: boolean;
  capabilities: readonly ConnectorCapabilityDefinition[];
  notes: readonly string[];
}

const read = (key: string, inputKeys: readonly string[], requiredScopes: readonly string[], maxAgeHours: number): ConnectorCapabilityDefinition =>
  ({ key, mode: "read", inputKeys, requiredScopes, maxAgeHours });

/**
 * A vetted, descriptive catalog — not a claim that a provider is connected,
 * approved, available in a particular region, or currently supported by a live adapter.
 * Every provider requires its official API or authorized partner access.
 */
export const connectorCatalog: readonly ConnectorCatalogEntry[] = [
  {
    provider: "google-search-console", displayName: "Google Search Console", category: "search",
    lifecycle: "catalog_only", authentication: "oauth2", officialApiRequired: true,
    capabilities: [read("seo.search-performance.read", ["search_impressions", "search_clicks", "average_position", "search_queries", "landing_pages"], ["https://www.googleapis.com/auth/webmasters.readonly"], 48)],
    notes: ["Read-only Search Analytics and verified property access.", "No live adapter is included in this package."],
  },
  {
    provider: "yandex-webmaster", displayName: "Яндекс Вебмастер", category: "search",
    lifecycle: "catalog_only", authentication: "oauth2", officialApiRequired: true,
    capabilities: [read("seo.search-performance.read", ["search_impressions", "search_clicks", "average_position", "search_queries", "landing_pages", "indexing_status"], ["webmaster:hostinfo", "webmaster:verify"], 48)],
    notes: ["Requires authorized access to the relevant site and supported API methods.", "No live adapter is included in this package."],
  },
  {
    provider: "yandex-metrica", displayName: "Яндекс Метрика", category: "analytics",
    lifecycle: "catalog_only", authentication: "oauth2", officialApiRequired: true,
    capabilities: [read("analytics.web.read", ["sessions", "goal_completions", "traffic_sources", "landing_page_sessions", "conversion_rate"], ["metrika:read"], 24)],
    notes: ["Counters and goals must be mapped explicitly; raw sessions are not equivalent to paid leads."],
  },
  {
    provider: "yandex-direct", displayName: "Яндекс Директ", category: "advertising",
    lifecycle: "catalog_only", authentication: "oauth2", officialApiRequired: true,
    capabilities: [read("advertising.performance.read", ["attributable_spend", "attributable_conversions", "campaign_clicks", "campaign_impressions", "attribution_method"], ["direct:read"], 24)],
    notes: ["This entry describes reporting only; campaign mutation and spend are separate gated capabilities."],
  },
  {
    provider: "restaurant-pos-generic", displayName: "Restaurant POS / кассовая система", category: "restaurant_pos",
    lifecycle: "catalog_only", authentication: "partner_access", officialApiRequired: true,
    capabilities: [
      read("restaurant.orders.read", ["completed_orders_or_covers", "net_sales", "covers", "period", "food_revenue", "ingredient_cost", "accounting_method", "labor_cost", "currency"], ["orders:read", "reports:read"], 24),
    ],
    notes: ["Generic connector profile only; select a vendor-specific adapter after confirming official API/partner access and accounting semantics."],
  },
  {
    provider: "restaurant-reservations-generic", displayName: "Restaurant reservations platform", category: "reservations",
    lifecycle: "catalog_only", authentication: "partner_access", officialApiRequired: true,
    capabilities: [
      read("restaurant.reservations.read", ["completed_seatings", "available_tables", "no_show_count", "confirmed_reservations", "used_capacity", "available_capacity", "period"], ["reservations:read", "capacity:read"], 12),
    ],
    notes: ["Reservation and capacity definitions must be reconciled with the POS source to avoid double counting."],
  },
  ...(["intickets", "yandex-afisha", "radario", "timepad", "ticketscloud"] as const).map((provider) => ({
    provider,
    displayName: ({ intickets: "Intickets", "yandex-afisha": "Яндекс Афиша / Билеты", radario: "Radario", timepad: "Timepad", ticketscloud: "Ticketscloud" } as const)[provider],
    category: "ticketing" as const,
    lifecycle: "catalog_only" as const,
    authentication: "partner_access" as const,
    officialApiRequired: true,
    capabilities: [
      read("ticketing.sales.read", ["confirmed_ticket_count", "cancellation_and_refund_policy", "period", "net_ticket_sales", "period_days", "refunded_tickets", "paid_tickets", "cohort_period", "recognized_revenue", "currency", "accounting_method"], ["sales:read"], 12),
      read("ticketing.inventory.read", ["saleable_inventory"], ["inventory:read"], 6),
    ],
    notes: ["Future adapter only; require official API or written partner authorization, provider-specific scope verification and refund/inventory reconciliation."],
  })),
];

export function validateConnectorCatalog(entries: readonly ConnectorCatalogEntry[]): ConnectorCatalogEntry[] {
  const providers = new Set<string>();
  for (const entry of entries) {
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(entry.provider) || !entry.displayName.trim() || providers.has(entry.provider)) {
      throw new Error("Connector provider identifiers must be valid and unique.");
    }
    providers.add(entry.provider);
    const capabilities = new Set<string>();
    for (const capability of entry.capabilities) {
      if (!capability.key.trim() || capabilities.has(capability.key) || !capability.inputKeys.length ||
          capability.inputKeys.some((key) => !key.trim()) || capability.requiredScopes.some((scope) => !scope.trim()) ||
          !Number.isFinite(capability.maxAgeHours) || capability.maxAgeHours <= 0) {
        throw new Error("Connector capability definition is invalid: " + entry.provider);
      }
      capabilities.add(capability.key);
      if (capability.mode !== "read" && capability.inputKeys.length) {
        throw new Error("Only read capabilities may supply discovery inputs: " + capability.key);
      }
    }
  }
  return [...entries];
}

/** Convert catalog metadata to planner definitions; never creates a connection or grants permission. */
export function toDiscoverySourceDefinitions(entries: readonly ConnectorCatalogEntry[] = connectorCatalog): DiscoverySourceDefinition[] {
  validateConnectorCatalog(entries);
  return entries.flatMap((entry) => entry.capabilities
    .filter((capability) => capability.mode === "read")
    .map((capability) => ({
      provider: entry.provider,
      capability: capability.key,
      inputKeys: [...capability.inputKeys],
      requiredScopes: [...capability.requiredScopes],
      maxAgeHours: capability.maxAgeHours,
    })));
}

export function findConnectorCatalogEntry(provider: string, entries: readonly ConnectorCatalogEntry[] = connectorCatalog): ConnectorCatalogEntry | undefined {
  return entries.find((entry) => entry.provider === provider);
}
