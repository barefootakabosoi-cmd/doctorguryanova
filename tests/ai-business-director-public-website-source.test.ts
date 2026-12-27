import { describe, expect, it, vi } from "vitest";
import { PublicWebsiteDiscoverySource } from "../packages/ai-business-director-discovery/src/public-website-source";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";

const tenantId = "11111111-1111-4111-8111-111111111111" as TenantId;
const request = {
  tenantId,
  generatedAt: "2026-12-28T10:00:00.000Z",
  context: {
    businessName: "Example", industry: "services", offers: [], targetAudiences: [],
    geographies: [], ownerGoals: [], constraints: [], currency: "EUR",
    publicWebsiteUrls: ["https://example.test/", "https://example.test/services", "https://example.test/blog/post", "http://example.test/insecure", "https://other.test/"],
  },
};

describe("public website discovery source", () => {
  it("collects only allowlisted public business pages without cookies or redirects", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("error");
      expect(init?.credentials).toBe("omit");
      const html = "<html><head><title>Services</title><script>secret()</script></head><body><nav>Navigation</nav><main><h1>Online consultation</h1><p>" + "Public service information. ".repeat(12) + "</p></main></body></html>";
      return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    });
    const source = new PublicWebsiteDiscoverySource({ allowedHosts: ["example.test"], fetchImpl });
    const observations = await source.collect(request);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(observations).toHaveLength(2);
    expect(observations[0]).toMatchObject({ tenantId, source: "public-website", dataClass: "public_business" });
    expect(observations[0].summary).toContain("Online consultation");
    expect(observations[0].summary).not.toContain("secret()");
    expect(observations[0].summary).not.toContain("Navigation");
    expect(observations.every(item => !item.reference?.includes("/blog"))).toBe(true);
  });

  it("rejects unsafe allowlist values and tolerates unavailable pages", async () => {
    expect(() => new PublicWebsiteDiscoverySource({ allowedHosts: [] })).toThrow("public_website_discovery_host_allowlist_required");
    const source = new PublicWebsiteDiscoverySource({
      allowedHosts: ["example.test"],
      fetchImpl: async () => { throw new Error("network"); },
    });
    await expect(source.collect(request)).resolves.toEqual([]);
  });
});
