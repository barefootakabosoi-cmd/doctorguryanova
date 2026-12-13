import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { parsePaidValue } from "../src/lib/marketing/conversions";

// --- parsePaidValue unit tests ---

describe("parsePaidValue: payment create marker vs successful payment", () => {
  it("boolean true → NOT completed", () => {
    expect(parsePaidValue(true).completed).toBe(false);
  });
  it("string 'true' → NOT completed", () => {
    expect(parsePaidValue("true").completed).toBe(false);
  });
  it('status=completed → completed', () => {
    expect(parsePaidValue('{"status":"completed"}').completed).toBe(true);
  });
  it('status=succeeded → completed', () => {
    expect(parsePaidValue('{"status":"succeeded"}').completed).toBe(true);
  });
  it('status=paid → completed', () => {
    expect(parsePaidValue('{"status":"paid"}').completed).toBe(true);
  });
  it('status=partial → completed', () => {
    expect(parsePaidValue('{"status":"partial"}').completed).toBe(true);
  });
  it('status=pending → not completed', () => {
    expect(parsePaidValue('{"status":"pending"}').completed).toBe(false);
  });
  it('status=refunded → not completed', () => {
    expect(parsePaidValue('{"status":"refunded"}').completed).toBe(false);
  });
  it('status=cancelled → not completed', () => {
    expect(parsePaidValue('{"status":"cancelled"}').completed).toBe(false);
  });
  it("null → not completed", () => {
    expect(parsePaidValue(null).completed).toBe(false);
  });
  it("undefined → not completed", () => {
    expect(parsePaidValue(undefined).completed).toBe(false);
  });
});

// --- getConversionsData integration ---

let redisMock: { scan: any; mget: any };
vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function(){return redisMock}) }));
vi.mock("../src/lib/marketing/metrika", () => ({
  getGoalConversions: vi.fn(),
  getSearchQueries: vi.fn(),
}));

/** Сбрасывает in-memory кеш между тестами */
async function clearConvCache() {
  const { clearConversionsCache } = await import("../src/lib/marketing/conversions");
  clearConversionsCache();
}

describe("getConversionsData with mocked Redis", () => {

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.KV_REST_API_URL = "https://test.upstash.io";
    process.env.KV_REST_API_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_TOKEN = "test-metrika";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";

    redisMock = { scan: vi.fn(), mget: vi.fn() };
  });

  afterEach(async () => {
    await clearConvCache();
  });

  async function mockGoalConversions(gc: any) {
    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    vi.mocked(getGoalConversions).mockResolvedValue(gc);
  }

  it("period metrics (bookingsCreated/paymentsCreated/paymentsSucceeded) are null", async () => {
    redisMock.scan.mockResolvedValue(["0", []]);
    redisMock.mget.mockResolvedValue([]);
    await mockGoalConversions({
      phoneClicks: { current: 5, previous: 3, changePct: 66.7 },
      formSubmits: { current: 2, previous: 1, changePct: 100 },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.conversions.bookingsCreated.current).toBeNull();
    expect(result.conversions.paymentsCreated.current).toBeNull();
    expect(result.conversions.paymentsSucceeded.current).toBeNull();
    expect(result.conversions.phoneClicks.current).toBe(5);
    expect(result.conversions.formSubmits.current).toBe(2);
    expect(result.storedRecords.bookings).toBe(0);
    expect(result.storedRecords.paid).toBe(0);
    expect(result.storedRecords.paymentStates).toBe(0);
  });

  it("mget all paid keys, counts statuses correctly", async () => {
    const paidKeys = ["paid:1", "paid:2", "paid:3", "paid:4", "paid:5"];
    const paidValues = [true, '{"status":"completed"}', '{"status":"pending"}', '{"status":"partial"}', '{"status":"refunded"}'];
    redisMock.scan
      .mockResolvedValueOnce(["0", ["booking:details:1"]])
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget.mockResolvedValue(paidValues);
    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(redisMock.mget).toHaveBeenCalledWith(...paidKeys);
    expect(result.storedRecords.paymentStates).toBe(5);
    expect(result.storedRecords.paid).toBe(2); // completed + partial
    expect(result.storedRecords.bookings).toBe(1);
  });

  it(">50 paid keys: mget all, no sampling", async () => {
    const count = 100;
    const paidKeys = Array.from({ length: count }, (_, i) => `paid:${i}`);
    const paidValues = paidKeys.map((_, i) =>
      i % 2 === 0 ? '{"status":"completed"}' : '{"status":"pending"}'
    );
    redisMock.scan
      .mockResolvedValueOnce(["0", ["booking:details:1"]])
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget.mockResolvedValue(paidValues);
    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(redisMock.mget).toHaveBeenCalledWith(...paidKeys);
    expect(result.storedRecords.paymentStates).toBe(100);
    expect(result.storedRecords.paid).toBe(50);
    const paidSource = result.sources.find((s: any) => s.id === "redis-paid");
    expect(paidSource?.status).toBe("ok");
  });

  it("SCAN truncation => paid=null, booking=null, source=partial", async () => {
    const cap = 2000;
    const paidKeys = Array.from({ length: cap }, (_, i) => `paid:${i}`);
    redisMock.scan
      .mockResolvedValueOnce(["0", Array.from({ length: cap }, (_, i) => `booking:${i}`)]) // booking тоже truncated
      .mockResolvedValueOnce(["1", paidKeys]); // cursor 1 = truncation
    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    // При truncation — null, без mget
    expect(result.storedRecords.paymentStates).toBeNull();
    expect(result.storedRecords.paid).toBeNull();
    expect(result.storedRecords.bookings).toBeNull();
    expect(redisMock.mget).not.toHaveBeenCalled();

    const paidSource = result.sources.find((s: any) => s.id === "redis-paid");
    expect(paidSource?.status).toBe("partial");
    expect(paidSource?.message).toContain("лимит");

    const bookingSource = result.sources.find((s: any) => s.id === "redis-booking");
    expect(bookingSource?.status).toBe("partial");
  });

  it("missing KV credentials => no scan, sources=not-configured", async () => {
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.storedRecords.bookings).toBeNull();
    expect(result.storedRecords.paid).toBeNull();
    expect(result.storedRecords.paymentStates).toBeNull();
    expect(redisMock.scan).not.toHaveBeenCalled();
    const bookingSource = result.sources.find((s: any) => s.id === "redis-booking");
    expect(bookingSource?.status).toBe("not-configured");
  });
});

describe("getConversionsData — Metrika source error propagation", () => {
  let redisMock: { scan: any; mget: any };

  beforeEach(async () => {
    vi.clearAllMocks();
    process.env.KV_REST_API_URL = "https://test.upstash.io";
    process.env.KV_REST_API_TOKEN = "test-token";
    process.env.YANDEX_METRIKA_TOKEN = "test-metrika";
    process.env.YANDEX_METRIKA_COUNTER_ID = "12345";
    redisMock = { scan: vi.fn(), mget: vi.fn() };
    const { clearConversionsCache } = await import("../src/lib/marketing/conversions");
    clearConversionsCache();
  });

  afterEach(async () => {
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    delete process.env.YANDEX_METRIKA_TOKEN;
    delete process.env.YANDEX_METRIKA_COUNTER_ID;
    const { clearConversionsCache } = await import("../src/lib/marketing/conversions");
    clearConversionsCache();
  });

  it("includes metrika source error when getGoalConversions returns sourceState error", async () => {
    redisMock.scan.mockResolvedValue(["0", []]);
    redisMock.mget.mockResolvedValue([]);

    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    vi.mocked(getGoalConversions).mockResolvedValue({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
      sourceState: {
        id: "metrika",
        label: "Яндекс.Метрика",
        status: "error",
        message: "metrika-api 500: internal error",
      },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const metrikaSource = result.sources.find((s) => s.id === "metrika");
    expect(metrikaSource).toBeDefined();
    expect(metrikaSource!.status).toBe("error");
    expect(metrikaSource!.message).toContain("500");
  });
});
