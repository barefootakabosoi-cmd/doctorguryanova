import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { normaliseSource, metricValue as metric, clearMetrikaCache } from "../src/lib/marketing/metrika";

// ─── normaliseSource ─────────────────────────────────────────────

describe("normaliseSource", () => {
  it("maps 'search' to search", () => {
    expect(normaliseSource("search")).toEqual({ id: "search", label: "Поисковые системы" });
  });
  it("maps 'organic' to search", () => {
    expect(normaliseSource("organic")).toEqual({ id: "search", label: "Поисковые системы" });
  });
  it("maps 'direct' to direct", () => {
    expect(normaliseSource("direct")).toEqual({ id: "direct", label: "Прямые заходы" });
  });
  it("maps 'social' to social", () => {
    expect(normaliseSource("social")).toEqual({ id: "social", label: "Соцсети" });
  });
  it("maps 'yandex direct' to ad", () => {
    expect(normaliseSource("yandex direct")).toEqual({ id: "ad", label: "Реклама" });
  });
  it("maps 'referral' to referral", () => {
    expect(normaliseSource("referral")).toEqual({ id: "referral", label: "Переходы с сайтов" });
  });
  it("maps 'internal' to internal", () => {
    expect(normaliseSource("internal")).toEqual({ id: "internal", label: "Внутренние" });
  });
  it("is case-insensitive and trims", () => {
    expect(normaliseSource("  SOCIAL ")).toEqual({ id: "social", label: "Соцсети" });
  });
  it("falls back to cleaned key for unknown sources", () => {
    expect(normaliseSource("telegram")).toEqual({ id: "telegram", label: "telegram" });
  });
  it("sanitises fallback id", () => {
    expect(normaliseSource("some weird !source")).toEqual({ id: "some_weird__source", label: "some weird !source" });
  });
});

// ─── getMetrics ──────────────────────────────────────────────────

vi.mock("@/lib/metrika-client", () => ({
  fetchMetrika: vi.fn(),
  getConfig: vi.fn(),
  combineSignals: vi.fn(),
}));

async function clearCache() {
  const { clearMetrikaCache } = await import("../src/lib/marketing/metrika");
  clearMetrikaCache();
}

describe("getMetrics – traffic source extraction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
  });

  afterEach(async () => {
    await clearCache();
  });

  it("correctly extracts traffic sources from dimension queries, not from totals", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);

    // Mock 4 calls in order:
    // 1. current totals → { totals: [visits, users, pageviews] }
    // 2. previous totals
    // 3. current sources → { data: [{ dimensions: [...], metrics: [...] }, ...] }
    // 4. previous sources
    vi.mocked(fetchMetrika)
      // Call 1: current totals
      .mockResolvedValueOnce({
        data: { totals: [200, 80, 400], total_rows: 1 },
      })
      // Call 2: previous totals
      .mockResolvedValueOnce({
        data: { totals: [150, 60, 300], total_rows: 1 },
      })
      // Call 3: current sources with dimensions
      .mockResolvedValueOnce({
        data: {
          data: [
            { dimensions: [{ id: "search", name: "Поисковые системы" }], metrics: [80] },
            { dimensions: [{ id: "direct", name: "Прямые заходы" }], metrics: [60] },
            { dimensions: [{ id: "social", name: "Соцсети" }], metrics: [30] },
            { dimensions: [{ id: "ad", name: "Реклама" }], metrics: [20] },
            { dimensions: [{ id: "link", name: "Внешние ссылки" }], metrics: [10] },
          ],
          totals: [200],
          total_rows: 5,
        },
      })
      // Call 4: previous sources with dimensions
      .mockResolvedValueOnce({
        data: {
          data: [
            { dimensions: [{ id: "search", name: "Поисковые системы" }], metrics: [60] },
            { dimensions: [{ id: "direct", name: "Прямые заходы" }], metrics: [50] },
            { dimensions: [{ id: "social", name: "Соцсети" }], metrics: [20] },
            { dimensions: [{ id: "ad", name: "Реклама" }], metrics: [15] },
            { dimensions: [{ id: "link", name: "Внешние ссылки" }], metrics: [5] },
          ],
          totals: [150],
          total_rows: 5,
        },
      });

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("30d");

    // Totals come from totals responses (first two calls)
    expect(result.visits.current).toBe(200);
    expect(result.visits.previous).toBe(150);
    expect(result.users.current).toBe(80);
    expect(result.users.previous).toBe(60);
    expect(result.pageviews.current).toBe(400);
    expect(result.pageviews.previous).toBe(300);

    // Source metrics come from dimension responses (last two calls)
    expect(result.searchVisits.current).toBe(80);
    expect(result.searchVisits.previous).toBe(60);
    expect(result.directVisits.current).toBe(60);
    expect(result.directVisits.previous).toBe(50);
    expect(result.socialVisits.current).toBe(30);
    expect(result.socialVisits.previous).toBe(20);
    expect(result.adVisits.current).toBe(20);
    expect(result.adVisits.previous).toBe(15);

    // trafficSources array
    expect(result.trafficSources).toHaveLength(6); // all SOURCE_MAP keys

    const search = result.trafficSources.find((s) => s.source === "Поисковые системы");
    expect(search).toBeDefined();
    expect(search!.visits).toBe(80);
    expect(search!.previousVisits).toBe(60);
    expect(search!.changePct).toBeCloseTo(33.3, 1);

    const direct = result.trafficSources.find((s) => s.source === "Прямые заходы");
    expect(direct).toBeDefined();
    expect(direct!.visits).toBe(60);
    expect(direct!.previousVisits).toBe(50);


    // referral — proves id=link (not in name aliases) maps to referral via normaliseSourceMap (id priority over name)
    const referral = result.trafficSources.find((s) => s.source === "Переходы с сайтов");
    expect(referral).toBeDefined();
    expect(referral!.visits).toBe(10);
    expect(referral!.previousVisits).toBe(5);
    // Verify 4 API calls were made
    expect(fetchMetrika).toHaveBeenCalledTimes(4);
  });

  it("handles missing source data gracefully", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);

    // Totals OK, but source dimension responses have no data
    vi.mocked(fetchMetrika)
      .mockResolvedValueOnce({ data: { totals: [100, 50, 200], total_rows: 1 } })
      .mockResolvedValueOnce({ data: { totals: [80, 40, 160], total_rows: 1 } })
      .mockResolvedValueOnce({ data: { data: [], totals: [0], total_rows: 0 } })
      .mockResolvedValueOnce({ data: { data: [], totals: [0], total_rows: 0 } });

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("30d");

    // Totals still work
    expect(result.visits.current).toBe(100);
    expect(result.visits.previous).toBe(80);

    // Sources are zeroed
    expect(result.searchVisits.current).toBe(0);
    expect(result.searchVisits.previous).toBeNull();

    // trafficSources all have 0 visits
    result.trafficSources.forEach((s) => {
      expect(s.visits).toBe(0);
    });
  });

  it("returns empty metrics when totals response has no data", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);

    vi.mocked(fetchMetrika)
      .mockResolvedValueOnce({ data: null, error: "metrika-api 500" })
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: null })
      .mockResolvedValueOnce({ data: null });

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("30d");

    expect(result.visits.current).toBeNull();
    expect(result.sourceState.status).toBe("error");
    expect(result.trafficSources).toEqual([]);
  });

  it("returns empty metrics when not configured", async () => {
    const { getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue(null);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("30d");

    expect(result.visits.current).toBeNull();
    expect(result.sourceState.status).toBe("not-configured");
    expect(result.trafficSources).toEqual([]);
    // No API calls made
    const { fetchMetrika } = await import("@/lib/metrika-client");
    expect(fetchMetrika).not.toHaveBeenCalled();
  });
});

// ─── getTrafficSources ───────────────────────────────────────────

describe("getTrafficSources", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
  });

  afterEach(async () => {
    await clearCache();
  });

  it("returns trafficSources from getMetrics", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);

    vi.mocked(fetchMetrika)
      .mockResolvedValueOnce({ data: { totals: [100, 50, 200], total_rows: 1 } })
      .mockResolvedValueOnce({ data: { totals: [80, 40, 160], total_rows: 1 } })
      .mockResolvedValueOnce({
        data: {
          data: [
            { dimensions: [{ id: "search", name: "Поисковые системы" }], metrics: [40] },
            { dimensions: [{ id: "direct", name: "Прямые заходы" }], metrics: [30] },
          ],
          totals: [100],
          total_rows: 2,
        },
      })
      .mockResolvedValueOnce({
        data: {
          data: [
            { dimensions: [{ id: "search", name: "Поисковые системы" }], metrics: [30] },
            { dimensions: [{ id: "direct", name: "Прямые заходы" }], metrics: [25] },
          ],
          totals: [80],
          total_rows: 2,
        },
      });

    const { getTrafficSources } = await import("../src/lib/marketing/metrika");
    const sources = await getTrafficSources("30d");

    expect(sources).toHaveLength(6);
    const search = sources.find((s) => s.source === "Поисковые системы");
    expect(search?.visits).toBe(40);
    expect(search?.previousVisits).toBe(30);
  });
});

// ─── metricValue (imported helper) ───────────────────────────────

describe("metricValue (re-exported)", () => {
  it("calculates changePct correctly", () => {
    expect(metric(100, 50).changePct).toBe(100);
  });
  it("returns null changePct when previous is 0", () => {
    expect(metric(100, 0).changePct).toBeNull();
  });
  it("returns null changePct when previous is null", () => {
    expect(metric(100, null).changePct).toBeNull();
  });
  it("handles negative change", () => {
    expect(metric(25, 100).changePct).toBe(-75);
  });
  it("returns nulls for null inputs", () => {
    const m = metric(null, null);
    expect(m.current).toBeNull();
    expect(m.previous).toBeNull();
    expect(m.changePct).toBeNull();
  });
});
