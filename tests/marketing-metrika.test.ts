import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { matchGoalName, metricValue } from "../src/lib/marketing/metrika";

// --- matchGoalName (реальная функция) ---

describe("matchGoalName: exact match only", () => {
  it("finds phone_click", () => expect(matchGoalName("phone_click")).toBe("phone_click"));
  it("finds phone click with space", () => expect(matchGoalName("phone click")).toBe("phone_click"));
  it("finds PHONE_CLICK", () => expect(matchGoalName("PHONE_CLICK")).toBe("phone_click"));
  it("finds booking_submit", () => expect(matchGoalName("booking_submit")).toBe("booking_submit"));
  it("finds Booking Submit", () => expect(matchGoalName("Booking Submit")).toBe("booking_submit"));
  it("null for fuzzy names", () => {
    expect(matchGoalName("phone_click_v2")).toBeNull();
    expect(matchGoalName("booking submit form")).toBeNull();
  });
  it("null for empty", () => expect(matchGoalName("")).toBeNull());
  it("handles whitespace", () => {
    expect(matchGoalName("  phone_click  ")).toBe("phone_click");
  });
});

// --- metricValue (реальная функция) ---

describe("metricValue calculation", () => {
  it("changePct 100", () => expect(metricValue(100, 50).changePct).toBe(100));
  it("null when prev=0", () => expect(metricValue(100, 0).changePct).toBeNull());
  it("null when prev=null", () => expect(metricValue(100, null).changePct).toBeNull());
  it("all nulls", () => {
    const m = metricValue(null, null);
    expect(m.current).toBeNull();
    expect(m.previous).toBeNull();
    expect(m.changePct).toBeNull();
  });
  it("negative change", () => expect(metricValue(25, 100).changePct).toBe(-75));
});

// --- getGoalConversions ---

vi.mock("@/lib/metrika-client", () => ({
  fetchMetrika: vi.fn(),
  getConfig: vi.fn(),
  combineSignals: vi.fn(),
}));

/** Сбрасывает in-memory кеш между тестами */
async function clearMetrikaCache() {
  const { clearMetrikaCache } = await import("../src/lib/marketing/metrika");
  clearMetrikaCache();
}

describe("getGoalConversions with mocked fetchMetrika", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.YANDEX_METRIKA_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
  });

  afterEach(async () => {
    await clearMetrikaCache();
  });

  it("returns phoneClicks and formSubmits when goals match exactly", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);
    vi.mocked(fetchMetrika)
      .mockResolvedValueOnce({ data: { goals: [{ id: 100, name: "phone_click" }, { id: 200, name: "booking_submit" }] } })
      .mockResolvedValueOnce({ data: { totals: [10, 5], total_rows: 2 } })
      .mockResolvedValueOnce({ data: { totals: [8, 3], total_rows: 2 } });

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("30d");

    expect(result.phoneClicks.current).toBe(10);
    expect(result.phoneClicks.previous).toBe(8);
    expect(result.formSubmits.current).toBe(5);
    expect(result.formSubmits.previous).toBe(3);
  });

  it("returns nulls when goal IDs not found", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);
    // Только goals call — data calls не делаются, т.к. goalIds пуст
    vi.mocked(fetchMetrika).mockResolvedValueOnce({
      data: { goals: [{ id: 100, name: "other_goal" }] },
    });
    vi.mocked(fetchMetrika).mockResolvedValue({ data: null } as any); // fallback

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("30d");

    expect(result.phoneClicks.current).toBeNull();
    expect(result.formSubmits.current).toBeNull();
    // data calls не делались
    expect(fetchMetrika).toHaveBeenCalledTimes(1);
  });

  it("returns nulls when API returns error", async () => {
    const { fetchMetrika, getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue({ token: "test", counterId: "12345" } as any);
    vi.mocked(fetchMetrika).mockResolvedValue({ data: null, error: "metrika-api 401" });

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("30d");

    expect(result.phoneClicks.current).toBeNull();
    expect(result.formSubmits.current).toBeNull();
  });

  it("returns nulls when not configured", async () => {
    const { getConfig } = await import("@/lib/metrika-client");
    vi.mocked(getConfig).mockReturnValue(null);

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    const result = await getGoalConversions("30d");

    expect(result.phoneClicks.current).toBeNull();
    expect(result.formSubmits.current).toBeNull();
  });
});
