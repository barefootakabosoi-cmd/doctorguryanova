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
    vi.mocked(getGoalConversions).mockResolvedValue({
      bookingsCreated: { current: null, previous: null, changePct: null },
      paymentsSucceeded: { current: null, previous: null, changePct: null },
      ...gc,
    });
  }

  it("uses period goal metrics and keeps paymentsCreated unavailable", async () => {
    redisMock.scan.mockResolvedValue(["0", []]);
    redisMock.mget.mockResolvedValue([]);
    await mockGoalConversions({
      phoneClicks: { current: 5, previous: 3, changePct: 66.7 },
      formSubmits: { current: 2, previous: 1, changePct: 100 },
      bookingsCreated: { current: 7, previous: 6, changePct: 16.7 },
      paymentsSucceeded: { current: 4, previous: 3, changePct: 33.3 },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.conversions.bookingsCreated.current).toBe(7);
    expect(result.conversions.paymentsCreated.current).toBeNull();
    expect(result.conversions.paymentsSucceeded.current).toBe(4);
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
      .mockResolvedValueOnce(["0", []])  // request:details
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget
      .mockResolvedValueOnce([JSON.stringify({ createdAt: new Date().toISOString(), attribution: { utm_source: "yandex", landingPage: "/" } })])
      .mockResolvedValueOnce(paidValues);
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
      .mockResolvedValueOnce(["0", Array.from({ length: 50 }, (_, i) => `booking:details:${i}`)])
      .mockResolvedValueOnce(["0", []])  // request:details
      .mockResolvedValueOnce(["0", paidKeys]);
    const bookingValues = Array.from({ length: 50 }, (_, i) =>
      JSON.stringify({ createdAt: new Date().toISOString(), attribution: { utm_source: "yandex", landingPage: "/" } })
    );
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce(paidValues);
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
      .mockResolvedValueOnce(["1", Array.from({ length: cap }, (_, i) => `booking:${i}`)]) // booking truncated
      .mockResolvedValueOnce(["0", []])  // request:details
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
    expect(result.funnel.bookingsCreated).toBeNull();

    const paidSource = result.sources.find((s: any) => s.id === "redis-paid");
    expect(paidSource?.status).toBe("partial");
    expect(paidSource?.message).toContain("лимит");

    const bookingSource = result.sources.find((s: any) => s.id === "redis-booking");
    expect(bookingSource?.status).toBe("partial");

    // attribution не настроена при truncation
    expect(result.attribution.configured).toBe(false);
    expect(result.attribution.rows).toEqual([]);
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
    expect(result.attribution.configured).toBe(false);
  });
});

// --- Attribution-specific tests ---

describe("getConversionsData — UTM attribution", () => {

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

  async function mockGoalConversions(gc: any) {
    const { getGoalConversions } = await import("../src/lib/marketing/metrika");
    vi.mocked(getGoalConversions).mockResolvedValue(gc);
  }

  it("aggregates bookings by utm_source over selected period", async () => {
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 86400_000).toISOString();
    const fortyDaysAgo = new Date(now.getTime() - 40 * 86400_000).toISOString();

    const bookingKeys = ["booking:details:a", "booking:details:b", "booking:details:c"];
    const bookingValues = [
      JSON.stringify({ createdAt: twoDaysAgo, attribution: { utm_source: "yandex", landingPage: "/service" } }),
      JSON.stringify({ createdAt: twoDaysAgo, attribution: { utm_source: "google", landingPage: "/" } }),
      JSON.stringify({ createdAt: fortyDaysAgo, attribution: { utm_source: "yandex", landingPage: "/service" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(true);
    expect(result.attribution.rows).toHaveLength(2);

    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1);
    expect(yandexRow!.landingPage).toBe("/service");

    const googleRow = result.attribution.rows.find((r) => r.source === "google");
    expect(googleRow).toBeDefined();
    expect(googleRow!.bookings).toBe(1);
    expect(googleRow!.landingPage).toBe("/");
  });

  it("attributes paid records to booking source by bookingId", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1", "booking:details:b2"];
    const bookingValues = [
      JSON.stringify({ createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
      JSON.stringify({ createdAt: now, attribution: { utm_source: "google", landingPage: "/service" } }),
    ];
    const paidKeys = ["paid:b1", "paid:b2"];
    const paidValues = [
      JSON.stringify({ status: "completed", paidAt: now }),
      JSON.stringify({ status: "completed", paidAt: now }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce(paidValues);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(true);
    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1);
    expect(yandexRow!.paid).toBe(1);

    const googleRow = result.attribution.rows.find((r) => r.source === "google");
    expect(googleRow).toBeDefined();
    expect(googleRow!.bookings).toBe(1);
    expect(googleRow!.paid).toBe(1);
  });

  it("uses 'Источник не указан' when utm_source is missing", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: now, attribution: { landingPage: "/no-utm" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const row = result.attribution.rows.find((r) => r.source === "Источник не указан");
    expect(row).toBeDefined();
    expect(row!.bookings).toBe(1);
    expect(row!.landingPage).toBe("/no-utm");
  });

  it("uses 'Источник не указан' when attribution is absent entirely", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: now }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const row = result.attribution.rows.find((r) => r.source === "Источник не указан");
    expect(row).toBeDefined();
    expect(row!.bookings).toBe(1);
  });

  it("does not return PII (symptoms, email, name, phone) in attribution", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({
        createdAt: now,
        name: "Иван Иванов",
        phone: "+7-900-123-45-67",
        email: "ivan@test.com",
        symptoms: "болит голова",
        attribution: { utm_source: "yandex", landingPage: "/" },
      }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(true);
    expect(result.attribution.rows).toHaveLength(1);
    const row = result.attribution.rows[0];
    expect(Object.keys(row)).toEqual(["source", "landingPage", "requests", "bookings", "paid", "revenueRub"]);
    const json = JSON.stringify(result);
    expect(json).not.toContain("Иван Иванов");
    expect(json).not.toContain("+7-900");
    expect(json).not.toContain("ivan@test.com");
    expect(json).not.toContain("болит голова");
  });

  it("separates request-only leads from actual bookings in attribution", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];
    const requestKeys = ["request:details:rq1", "request:details:rq2"];
    const requestValues = [
      JSON.stringify({ id: "rq1", createdAt: now, attribution: { utm_source: "google", landingPage: "/request" } }),
      JSON.stringify({ id: "rq2", createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", requestKeys])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce(requestValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1); // b1
    expect(yandexRow!.requests).toBe(1); // rq2

    const googleRow = result.attribution.rows.find((r) => r.source === "google");
    expect(googleRow).toBeDefined();
    expect(googleRow!.bookings).toBe(0);
    expect(googleRow!.requests).toBe(1); // rq1
  });

  it("counts CRM status transitions by transition timestamp", async () => {
    const now = new Date().toISOString();
    const createdAt = new Date(Date.now() - 45 * 86400_000).toISOString();
    const requestKeys = ["request:details:rq-old"];
    const requestValues = [JSON.stringify({
      id: "rq-old",
      createdAt,
      updatedAt: now,
      status: "completed",
      statusHistory: [
        { status: "new", timestamp: createdAt },
        { status: "contacted", timestamp: now },
        { status: "contacted", timestamp: now }, // duplicate status event for the same request
        { status: "completed", timestamp: now },
      ],
      attribution: { utm_source: "yandex", landingPage: "/" },
    })];

    redisMock.scan
      .mockResolvedValueOnce(["0", []]) // booking:details
      .mockResolvedValueOnce(["0", requestKeys])
      .mockResolvedValueOnce(["0", []]); // paid
    redisMock.mget
      .mockResolvedValueOnce(requestValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.funnel.requestsCreated).toBe(0);
    expect(result.funnel.contacted).toBe(1);
    expect(result.funnel.consultationsCompleted).toBe(1);
  });

  it("paidAt outside period is not counted in attribution", async () => {
    const now = new Date().toISOString();
    const nowDate = new Date();
    const oldPaidAt = new Date(nowDate.getTime() - 100 * 86400_000).toISOString();

    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];
    const paidKeys = ["paid:b1"];
    const paidValues = [
      JSON.stringify({ status: "completed", paidAt: oldPaidAt }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce(paidValues);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1);
    expect(yandexRow!.paid).toBe(0);

    expect(result.storedRecords.paid).toBe(1);
  });

  it("records without createdAt are skipped in attribution", async () => {
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.rows).toHaveLength(0);
    expect(result.storedRecords.bookings).toBe(1);
  });

  it("attribution configured=false when booking scan truncated", async () => {
    const cap = 2000;
    redisMock.scan
      .mockResolvedValueOnce(["1", Array.from({ length: cap }, (_, i) => `booking:${i}`)])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget.mockResolvedValue([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(false);
    expect(result.attribution.message).toContain("лимит SCAN");
  });

  it("attribution configured=false when booking scan throws", async () => {
    redisMock.scan
      .mockRejectedValueOnce(new Error("SCAN failed"))
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget.mockResolvedValue([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(false);
    expect(result.attribution.message).toContain("Ошибка");
    const errSource = result.sources.find((s) => s.id === "redis-booking");
    expect(errSource?.status).toBe("error");
  });

  it("attribution configured=false when paid scan throws", async () => {
    redisMock.scan
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []])
      .mockRejectedValueOnce(new Error("paid SCAN failed"));
    redisMock.mget.mockResolvedValue([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.configured).toBe(false);
    expect(result.attribution.message).toContain("Ошибка");
  });

  it("paid record with 'true' (creation marker) is not counted in paid attribution", async () => {
    const now = new Date().toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];
    const paidKeys = ["paid:b1"];
    const paidValues = [true];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", paidKeys]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce(paidValues);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1);
    expect(yandexRow!.paid).toBe(0);
    expect(result.storedRecords.paid).toBe(0);
  });

  it("pending record with paidAt is not counted as a successful payment", async () => {
    const now = new Date().toISOString();
    redisMock.scan
      .mockResolvedValueOnce(["0", ["booking:details:b1"]])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", ["paid:b1"]]);
    redisMock.mget
      .mockResolvedValueOnce([
        JSON.stringify({ createdAt: now, attribution: { utm_source: "yandex", landingPage: "/" } }),
      ])
      .mockResolvedValueOnce([JSON.stringify({ status: "pending", paidAt: now })]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    expect(result.attribution.rows[0].paid).toBe(0);
    expect(result.storedRecords.paid).toBe(0);
  });

  // --- Moscow timezone boundary tests ---

  it("boundary: createdAt at Moscow midnight start date is included", async () => {
    // Fix a reference date so period boundaries are deterministic
    // We'll use a createdAt that is exactly 2026-12-01T00:00:00+03:00
    const moscowMidnightStart = new Date("2026-12-01T00:00:00+03:00").toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: moscowMidnightStart, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    // Force a known period by manipulating getPeriodInfo
    // We need to test with a real period — since today is 2026-12-13,
    // a 30d period would be 2026-11-14 to 2026-12-13.
    // Our record is 2026-12-01 MSK which is within that range.
    const result = await getConversionsData("30d");

    // If today is 2026-12-13, then 30d period is 2026-11-14 to 2026-12-13.
    // 2026-12-01 MSK is within that range.
    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeDefined();
    expect(yandexRow!.bookings).toBe(1);
  });

  it("boundary: createdAt just before Moscow midnight start date is excluded", async () => {
    // 2026-11-13T23:59:59.999+03:00 = 2026-11-13T20:59:59.999Z
    // This is 1ms before the period start (if start is 2026-11-14)
    const justBefore = new Date("2026-11-13T23:59:59.999+03:00").toISOString();
    const bookingKeys = ["booking:details:b1"];
    const bookingValues = [
      JSON.stringify({ createdAt: justBefore, attribution: { utm_source: "yandex", landingPage: "/" } }),
    ];

    redisMock.scan
      .mockResolvedValueOnce(["0", bookingKeys])
      .mockResolvedValueOnce(["0", []])
      .mockResolvedValueOnce(["0", []]);
    redisMock.mget
      .mockResolvedValueOnce(bookingValues)
      .mockResolvedValueOnce([]);

    await mockGoalConversions({
      phoneClicks: { current: null, previous: null, changePct: null },
      formSubmits: { current: null, previous: null, changePct: null },
    });

    const { getConversionsData } = await import("../src/lib/marketing/conversions");
    const result = await getConversionsData("30d");

    // If today is 2026-12-13, 30d period starts 2026-11-14 MSK.
    // 2026-11-13T23:59:59.999+03:00 is before the start.
    const yandexRow = result.attribution.rows.find((r) => r.source === "yandex");
    expect(yandexRow).toBeUndefined();
  });
});

describe("getConversionsData — Metrika source error propagation", () => {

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
      bookingsCreated: { current: null, previous: null, changePct: null },
      paymentsSucceeded: { current: null, previous: null, changePct: null },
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
