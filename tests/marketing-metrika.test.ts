import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/metrika-client", () => ({
  fetchMetrika: vi.fn(),
  getConfig: vi.fn(),
}));

async function clearMetrikaCache() {
  const { clearMetrikaCache } = await import("../src/lib/marketing/metrika");
  clearMetrikaCache();
}

describe("getMetrics — error propagation", () => {
  let fetchMetrika: ReturnType<typeof vi.fn>;
  let getConfig: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
    await clearMetrikaCache();

    const metrikaClient = await import("@/lib/metrika-client");
    fetchMetrika = metrikaClient.fetchMetrika as ReturnType<typeof vi.fn>;
    getConfig = metrikaClient.getConfig as ReturnType<typeof vi.fn>;
    getConfig.mockReturnValue({ token: "test-token", counterId: "12345" });
  });

  afterEach(() => {
    delete process.env.YANDEX_METRIKA_TOKEN;
    delete process.env.YANDEX_METRIKA_COUNTER_ID;
  });

  const totalsOk = { data: { totals: [100, 50, 200], total_rows: 1 } };
  const sourcesOk = { data: { data: [
    { dimensions: [{ name: "search" }], metrics: [60] },
    { dimensions: [{ name: "direct" }], metrics: [30] },
  ], totals: [90], total_rows: 2 } };
  const emptySources = { data: { data: [], totals: [], total_rows: 0 } };

  it("returns ok when all 4 fetches succeed", async () => {
    fetchMetrika
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(sourcesOk)
      .mockResolvedValueOnce(sourcesOk);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("ok");
    expect(result.visits.current).toBe(100);
    expect(result.visits.previous).toBe(100);
    expect(result.users.current).toBe(50);
    expect(result.pageviews.current).toBe(200);
    expect(result.trafficSources.length).toBeGreaterThan(0);
  });

  it("returns ok with nulls on empty successful response", async () => {
    const emptyTotals = { data: { totals: [], total_rows: 0 } };
    fetchMetrika
      .mockResolvedValueOnce(emptyTotals)
      .mockResolvedValueOnce(emptyTotals)
      .mockResolvedValueOnce(emptySources)
      .mockResolvedValueOnce(emptySources);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("ok");
    expect(result.visits.current).toBeNull();
    expect(result.users.previous).toBeNull();
  });

  it("error on current totals -> source status error", async () => {
    fetchMetrika
      .mockResolvedValueOnce({ data: null, error: "metrika-api 400: bad request" })
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(sourcesOk)
      .mockResolvedValueOnce(sourcesOk);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("error");
    expect(result.sourceState.message).toContain("metrika-api");
    expect(result.visits.current).toBeNull();
    expect(result.trafficSources.length).toBe(0);
  });

  it("error on previous totals -> source status error", async () => {
    fetchMetrika
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce({ data: null, error: "timeout: Metrika API" })
      .mockResolvedValueOnce(sourcesOk)
      .mockResolvedValueOnce(sourcesOk);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("error");
    expect(result.sourceState.message).toContain("timeout");
    expect(result.visits.current).toBeNull();
  });

  it("error on current sources -> source status error", async () => {
    fetchMetrika
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce({ data: null, error: "metrika-api 500: internal error" })
      .mockResolvedValueOnce(sourcesOk);

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("error");
    expect(result.sourceState.message).toContain("500");
    expect(result.visits.current).toBeNull();
    expect(result.trafficSources.length).toBe(0);
  });

  it("error on previous sources -> source status error", async () => {
    fetchMetrika
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(totalsOk)
      .mockResolvedValueOnce(sourcesOk)
      .mockResolvedValueOnce({ data: null, error: "network-error: fetch failed" });

    const { getMetrics } = await import("../src/lib/marketing/metrika");
    const result = await getMetrics("7d");

    expect(result.sourceState.status).toBe("error");
    expect(result.sourceState.message).toContain("network-error");
    expect(result.visits.current).toBeNull();
  });
});

describe("getGoalConversions — error propagation", () => {
  let fetchMetrika: ReturnType<typeof vi.fn>;
  let getConfig: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
    await clearMetrikaCache();

    const metrikaClient = await import("@/lib/metrika-client");
    fetchMetrika = metrikaClient.fetchMetrika as ReturnType<typeof vi.fn>;
    getConfig = metrikaClient.getConfig as ReturnType<typeof vi.fn>;
    getConfig.mockReturnValue({ token: "test-token", counterId: "12345" });
  });

  afterEach(() => {
    delete process.env.YANDEX_METRIKA_TOKEN;
    delete process.env.YANDEX_METRIKA_COUNTER_ID;
  });

  const goalsResponse = { data: { goals: [
    { id: 123, name: "phone_click", type: "number" },
    { id: 456, name: "booking_submit", type: "number" },
  ] } };
  const conversionsOk = { data: { totals: [10, 5], total_rows: 1 } };

  it("returns sourceState error when current period fetch fails", async () => {
    fetchMetrika
      .mockResolvedValueOnce(goalsResponse)
      .mockResolvedValueOnce({ data: null, error: "metrika-api 500: internal error" })
      .mockResolvedValueOnce(conversionsOk);

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("7d");

    expect(result.sourceState).toBeDefined();
    expect(result.sourceState!.status).toBe("error");
    expect(result.sourceState!.message).toContain("500");
    expect(result.phoneClicks.current).toBeNull();
    expect(result.formSubmits.current).toBeNull();
  });

  it("returns sourceState error when previous period fetch fails", async () => {
    fetchMetrika
      .mockResolvedValueOnce(goalsResponse)
      .mockResolvedValueOnce(conversionsOk)
      .mockResolvedValueOnce({ data: null, error: "network-error: timeout" });

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("7d");

    expect(result.sourceState).toBeDefined();
    expect(result.sourceState!.status).toBe("error");
    expect(result.sourceState!.message).toContain("network-error");
    expect(result.phoneClicks.current).toBeNull();
    expect(result.formSubmits.current).toBeNull();
  });

  it("no sourceState when both fetches succeed", async () => {
    fetchMetrika
      .mockResolvedValueOnce(goalsResponse)
      .mockResolvedValueOnce(conversionsOk)
      .mockResolvedValueOnce(conversionsOk);

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("7d");

    expect(result.sourceState).toBeUndefined();
    expect(result.phoneClicks.current).toBe(10);
    expect(result.formSubmits.current).toBe(5);
  });

  it("maps booking_attempt, booking_created and payment_succeeded separately", async () => {
    const extendedGoals = { data: { goals: [
      { id: 123, name: "phone_click", type: "number" },
      { id: 456, name: "booking_submit", type: "number" },
      { id: 789, name: "booking_attempt", type: "number" },
      { id: 321, name: "booking_created", type: "number" },
      { id: 654, name: "payment_succeeded", type: "number" },
    ] } };
    const extendedTotals = { data: { totals: [10, 5, 7, 8, 4], total_rows: 1 } };
    fetchMetrika
      .mockResolvedValueOnce(extendedGoals)
      .mockResolvedValueOnce(extendedTotals)
      .mockResolvedValueOnce(extendedTotals);

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("7d");

    expect(result.phoneClicks.current).toBe(10);
    expect(result.formSubmits.current).toBe(7);
    expect(result.bookingsCreated.current).toBe(8);
    expect(result.paymentsSucceeded.current).toBe(4);
  });
});


describe("getTopPagesWithSourceState — quality reporting", () => {
  let fetchMetrika: ReturnType<typeof vi.fn>;
  let getConfig: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
    await clearMetrikaCache();
    const client = await import("@/lib/metrika-client");
    fetchMetrika = client.fetchMetrika as ReturnType<typeof vi.fn>;
    getConfig = client.getConfig as ReturnType<typeof vi.fn>;
    getConfig.mockReturnValue({ token: "test-token", counterId: "12345" });
  });

  afterEach(() => {
    delete process.env.YANDEX_METRIKA_TOKEN;
    delete process.env.YANDEX_METRIKA_COUNTER_ID;
  });

  it("reports API errors instead of turning them into a successful empty result", async () => {
    fetchMetrika
      .mockResolvedValueOnce({ data: null, error: "Metrika timeout" })
      .mockResolvedValueOnce({ data: { data: [], total_rows: 0 } });

    const { getTopPagesWithSourceState } = await import("../src/lib/marketing/metrika");
    const result = await getTopPagesWithSourceState("7d", 100);

    expect(result.pages).toEqual([]);
    expect(result.sourceState.id).toBe("metrika-top-pages");
    expect(result.sourceState.status).toBe("error");
    expect(result.sourceState.message).toContain("Metrika timeout");
  });

  it("distinguishes a successful empty response from an API failure", async () => {
    const empty = { data: { data: [], totals: [], total_rows: 0 } };
    fetchMetrika.mockResolvedValueOnce(empty).mockResolvedValueOnce(empty);

    const { getTopPagesWithSourceState } = await import("../src/lib/marketing/metrika");
    const result = await getTopPagesWithSourceState("7d", 100);

    expect(result.pages).toEqual([]);
    expect(result.sourceState.status).toBe("empty");
    expect(result.sourceState.id).toBe("metrika-top-pages");
  });

  it("reports successful page data separately from the traffic overview source", async () => {
    const pages = { data: { data: [
      { dimensions: [{ name: "https://doctorguryanova.ru/" }], metrics: [12] },
    ], total_rows: 1 } };
    fetchMetrika.mockResolvedValueOnce(pages).mockResolvedValueOnce(pages);

    const { getTopPagesWithSourceState } = await import("../src/lib/marketing/metrika");
    const result = await getTopPagesWithSourceState("7d", 100);

    expect(result.pages).toHaveLength(1);
    expect(result.sourceState.status).toBe("ok");
    expect(result.sourceState.id).toBe("metrika-top-pages");
  });
});
