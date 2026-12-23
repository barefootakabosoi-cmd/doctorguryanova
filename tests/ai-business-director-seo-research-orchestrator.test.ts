import { describe, expect, it } from "vitest";
import { collectSeoResearchSnapshot, type SeoResearchRequest, type SeoResearchSourceRegistry } from "../packages/ai-business-director-seo/src";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
const request: SeoResearchRequest = {
  tenantId: "tenant-a" as TenantId, property: "https://example.test",
  startDate: "2026-12-01", endDate: "2026-12-24", country: "RU", language: "ru",
};
const registry = (overrides: Partial<SeoResearchSourceRegistry> = {}): SeoResearchSourceRegistry => ({
  keywordSources: async () => [{ provider: "wordstat", fetchKeywords: async () => [
    { id: "k1", query: "консультация невролога", source: "wordstat", observedAt: "2026-12-20", searchVolume: 120 },
    { id: "bad", query: "", source: "wordstat", observedAt: "not-a-date" },
  ] }],
  performanceSources: async () => [{ provider: "gsc", fetchPerformance: async () => [
    { query: "невролог онлайн", page: "https://example.test/neurologist", clicks: 10, impressions: 100, ctr: 0.1, averagePosition: 4.2, observedAt: "2026-12-20T00:00:00Z", source: "gsc" },
  ] }],
  siteInventory: async () => ({ provider: "crawler", crawlPages: async () => [
    { url: "https://example.test/neurologist", title: "Невролог" },
    { url: "javascript:alert(1)" },
  ] }),
  ...overrides,
});
describe("SEO research orchestrator", () => {
  it("collects tenant-scoped sources independently and marks partial invalid responses", async () => {
    const snapshot = await collectSeoResearchSnapshot(request, { registry: registry(), now: () => "2026-12-24T12:00:00Z" });
    expect(snapshot.tenantId).toBe(request.tenantId);
    expect(snapshot.keywordRecords).toHaveLength(1);
    expect(snapshot.performanceRecords).toHaveLength(1);
    expect(snapshot.pages).toHaveLength(1);
    expect(snapshot.sourceStatus.find((s) => s.provider === "wordstat")?.status).toBe("partial");
    expect(snapshot.sourceStatus.find((s) => s.provider === "crawler")?.recordCount).toBe(1);
  });
  it("continues when one provider throws and never leaks exception details", async () => {
    const sources = registry({
      keywordSources: async () => [{ provider: "wordstat", fetchKeywords: async () => { throw new Error("access_token=secret"); } }],
    });
    const snapshot = await collectSeoResearchSnapshot(request, { registry: sources, now: () => "2026-12-24T12:00:00Z" });
    const failed = snapshot.sourceStatus.find((s) => s.provider === "wordstat");
    expect(failed?.status).toBe("unavailable");
    expect(failed?.safeMessage).not.toContain("secret");
    expect(snapshot.performanceRecords).toHaveLength(1);
  });
  it("records missing providers as unavailable instead of inventing empty success", async () => {
    const empty = registry({
      keywordSources: async () => [],
      performanceSources: async () => [],
      siteInventory: async () => undefined,
    });
    const snapshot = await collectSeoResearchSnapshot(request, { registry: empty, now: () => "2026-12-24T12:00:00Z" });
    expect(snapshot.sourceStatus.every((s) => s.status === "unavailable")).toBe(true);
  });
  it("rejects impossible calendar dates instead of normalizing them", async () => {
    let called = false;
    const sources = registry({ keywordSources: async () => { called = true; return []; } });
    await expect(collectSeoResearchSnapshot({ ...request, startDate: "2026-02-31" }, { registry: sources, now: () => "now" })).rejects.toThrow(/date range/);
    expect(called).toBe(false);
  });
  it("excludes records outside the requested observation window", async () => {
    const sources = registry({
      keywordSources: async () => [{ provider: "wordstat", fetchKeywords: async () => [
        { id: "inside", query: "невролог", source: "wordstat", observedAt: "2026-12-20", searchVolume: 10 },
        { id: "outside", query: "невролог цена", source: "wordstat", observedAt: "2026-11-20", searchVolume: 20 },
      ] }],
    });
    const snapshot = await collectSeoResearchSnapshot(request, { registry: sources, now: () => "2026-12-24T12:00:00Z" });
    expect(snapshot.keywordRecords.map((row) => row.id)).toEqual(["inside"]);
    expect(snapshot.sourceStatus.find((s) => s.provider === "wordstat")?.status).toBe("partial");
  });
  it("rejects malformed or reversed date ranges before calling sources", async () => {
    let called = false;
    const sources = registry({ keywordSources: async () => { called = true; return []; } });
    await expect(collectSeoResearchSnapshot({ ...request, startDate: "2026-13-40" }, { registry: sources, now: () => "now" })).rejects.toThrow(/date range/);
    await expect(collectSeoResearchSnapshot({ ...request, startDate: "2026-12-24", endDate: "2026-12-01" }, { registry: sources, now: () => "now" })).rejects.toThrow(/date range/);
    expect(called).toBe(false);
  });
});
