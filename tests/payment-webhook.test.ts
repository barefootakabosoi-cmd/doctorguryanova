import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRedisStore: Record<string, unknown> = {};

/**
 * Smart mockVerifyPayment: looks up bookingId from booking:order:{bookingId}
 * in the mock store using the paymentId. Falls back to defaults.
 */
const { mockRedis, mockTelegram, mockEmail, mockVerifyPayment, lookupVerifyResult } = vi.hoisted(() => {
  function storeLookup(paymentId: string, overrides?: Record<string, any>): any {
    const store = (globalThis as any).__mockRedisStore || {};
    for (const key of Object.keys(store)) {
      const match = key.match(/^booking:order:(.+)$/);
      if (match) {
        try {
          const order = JSON.parse(store[key] as string);
          if (order.paymentId === paymentId) {
            return {
              id: paymentId,
              status: "succeeded",
              paid: true,
              amount: { value: Number(order.amount).toFixed(2), currency: "RUB" },
              metadata: { booking_id: match[1], patient_email: order.email },
              ...overrides,
            };
          }
        } catch {}
      }
    }
    return {
      id: paymentId,
      status: "succeeded",
      paid: true,
      amount: { value: "3500.00", currency: "RUB" },
      metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      ...overrides,
    };
  }
  return {
    mockRedis: {
      get: vi.fn(async (key: string) => (globalThis as any).__mockRedisStore?.[key] ?? null),
      set: vi.fn(async (key: string, value: unknown, opts?: any) => {
        const s = (globalThis as any).__mockRedisStore;
        if (!s) return "OK";
        if (opts?.nx && s[key] !== undefined) return null;
        s[key] = value;
        return "OK";
      }),
      del: vi.fn(async (key: string) => { delete (globalThis as any).__mockRedisStore?.[key]; }),
      lpush: vi.fn(async (key: string, value: string) => {
        const s = (globalThis as any).__mockRedisStore;
        if (!s) return 1;
        if (!s[key]) s[key] = [];
        (s[key] as string[]).unshift(value);
        return (s[key] as string[]).length;
      }),
      lrange: vi.fn(async (key: string, start: number, stop: number) => {
        const s = (globalThis as any).__mockRedisStore;
        if (!s || !s[key]) return [];
        const arr = s[key] as string[];
        return stop === -1 ? arr.slice(start) : arr.slice(start, stop + 1);
      }),
      expire: vi.fn(async () => 1),
    },
    mockTelegram: vi.fn(async () => true),
    mockEmail: vi.fn(async () => true),
    mockVerifyPayment: vi.fn(async (paymentId: string) => storeLookup(paymentId)),
    lookupVerifyResult: storeLookup,
  };
});

beforeEach(() => {
  (globalThis as any).__mockRedisStore = mockRedisStore;
  vi.clearAllMocks();
});

vi.mock("@upstash/redis", () => ({
  Redis: vi.fn(function() { return mockRedis; }),
}));

vi.mock("@/lib/utils", () => ({
  esc: (s: unknown) => String(s ?? ""),
}));

function recordedEvents(bookingId: string): Set<string> {
  const s = (globalThis as any).__mockRedisStore;
  if (!s) return new Set();
  const key = `booking:payment-events:${bookingId}`;
  const raw = s[key];
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.map((x: string) => { try { return JSON.parse(x).type; } catch { return null; } }).filter(Boolean));
}

vi.mock("@/lib/payment-webhook", () => ({
  buildJitsiLink: (room: string) => "https://meet.jit.si/" + room + "#config",
  getOrCreateJitsiRoom: async (redis: any, bookingId: string) => {
    const key = "jitsi:" + bookingId;
    const saved = await redis.get(key);
    if (saved) return saved;
    const room = "guryanova-" + require("crypto").randomUUID();
    await redis.set(key, room, { ex: 86400 });
    return room;
  },
  parsePaymentState: (raw: unknown) => {
    if (!raw || typeof raw !== "string") return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && parsed.status) return parsed;
      return null;
    } catch { return null; }
  },
  acquireProcessingLock: async (redis: any, bookingId: string) => {
    const result = await redis.set("processing:" + bookingId, "1", { nx: true, ex: 300 });
    return result !== null;
  },
  releaseProcessingLock: async (redis: any, bookingId: string) => {
    await redis.del("processing:" + bookingId);
  },
  savePaymentState: async (redis: any, bookingId: string, state: any) => {
    await redis.set("paid:" + bookingId, JSON.stringify(state), { ex: 86400 * 90 });
  },
  saveExpectedOrder: async (redis: any, bookingId: string, order: any) => {
    await redis.set("booking:order:" + bookingId, JSON.stringify(order), { ex: 86400 * 90 });
  },
  verifyYooKassaPayment: async (paymentId: string, shopId: string, secretKey: string) => {
    return mockVerifyPayment(paymentId);
  },
  saveCancelledState: async (redis: any, bookingId: string, paymentId: string) => {
    await redis.set("cancelled:" + bookingId, paymentId, { ex: 86400 * 90 });
  },
  isPaymentCancelled: async (redis: any, bookingId: string) => {
    const val = await redis.get("cancelled:" + bookingId);
    return val !== null && val !== undefined;
  },
  releaseBookingSlot: async (redis: any, date: string, time: string, bookingId: string) => {
    const slotKey = "booking:" + date + ":" + time;
    const owner = await redis.get(slotKey);
    if (owner === bookingId) {
      await redis.del(slotKey);
      return true;
    }
    return false;
  },
  getBookingDateTime: async (redis: any, bookingId: string) => {
    const raw = await redis.get("booking:details:" + bookingId);
    if (!raw) return null;
    const details = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (details.date && details.time) return { date: details.date, time: details.time };
    return null;
  },
  isPaidPaymentValue: (raw: unknown) => {
    if (raw === "1") return true;
    if (!raw || typeof raw !== "string") return false;
    try {
      const state = JSON.parse(raw);
      return state?.status === "partial" || state?.status === "completed" || state?.status === "refunded";
    } catch { return false; }
  },
  hasEvent: async (redis: any, bookingId: string, eventType: string) => {
    return recordedEvents(bookingId).has(eventType);
  },
  addPaymentEvent: async (redis: any, bookingId: string, event: any) => {
    const key = `booking:payment-events:${bookingId}`;
    await redis.lpush(key, JSON.stringify(event));
    await redis.expire(key, 86400 * 90);
  },
  saveRefundState: async (redis: any, bookingId: string, paymentId: string, amount: string, currency: string) => {
    const refundState = {
      status: "refunded",
      refundedAt: new Date().toISOString(),
      refundPaymentId: paymentId,
    };
    await redis.set(`paid:${bookingId}`, JSON.stringify(refundState), { ex: 86400 * 90 });
    const key = `booking:payment-events:${bookingId}`;
    await redis.lpush(key, JSON.stringify({
      type: "refund.succeeded",
      paymentId,
      amount,
      currency,
      timestamp: new Date().toISOString(),
    }));
    await redis.expire(key, 86400 * 90);
  },
}));

vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: (...args: any[]) => (mockTelegram as any)(...args),
  sendEmail: (...args: any[]) => (mockEmail as any)(...args),
}));

import { POST } from "../src/app/api/payment/webhook/route";

function setupEnv() {
  process.env.TEST_MODE = "false";
  process.env.YOOKASSA_SHOP_ID = "shop";
  process.env.YOOKASSA_SECRET_KEY = "secret";
  process.env.KV_REST_API_URL = "https://redis.example.com";
  process.env.SITE_URL = "https://doctorguryanova.ru";
}

function yooEvent(overrides: Record<string, any> = {}) {
  return {
    event: "payment.succeeded",
    object: {
      id: "pi_123",
      status: "succeeded",
      amount: { value: "3500.00" },
      description: "Консультация невролога",
      metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      ...overrides,
    },
  };
}

function canceledEvent(overrides: Record<string, any> = {}) {
  return {
    event: "payment.canceled",
    object: {
      id: "pi_cancel_123",
      status: "canceled",
      amount: { value: "3500.00" },
      description: "Консультация невролога",
      metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      ...overrides,
    },
  };
}

function refundEvent(overrides: Record<string, any> = {}) {
  return {
    event: "refund.succeeded",
    object: {
      id: "rf_123",
      payment_id: "pi_123",
      status: "succeeded",
      amount: { value: "3500.00", currency: "RUB" },
      metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      ...overrides,
    },
  };
}

async function post(body: any, auth?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers["authorization"] = auth;
  return (POST as any)(new Request("https://doctorguryanova.ru/api/payment/webhook", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  }));
}

function addOrder(bookingId: string, paymentId: string, opts?: Record<string, any>) {
  mockRedisStore[`booking:order:${bookingId}`] = JSON.stringify({
    bookingId, paymentId, serviceId: "nevro",
    amount: 3500, currency: "RUB", email: "patient@test.com",
    createdAt: new Date().toISOString(),
    ...opts,
  });
}

function addDetails(bookingId: string, date: string, time: string) {
  mockRedisStore[`booking:details:${bookingId}`] = JSON.stringify({
    serviceId: "nevro", date, time, email: "patient@test.com",
  });
}

describe("Payment webhook — succeeded", () => {
  beforeEach(() => {
    setupEnv();
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    vi.clearAllMocks();
  });

  it("processes a valid payment.succeeded", async () => {
    const bookingId = "NM-test-booking";
    addOrder(bookingId, "pi_123");

    const encoded = Buffer.from("shop:secret").toString("base64");
    const res = await post(yooEvent(), `Basic ${encoded}`);
    expect(res.status).toBe(200);

    const paidRaw = mockRedisStore[`paid:${bookingId}`];
    expect(paidRaw).toBeDefined();
    const paid = typeof paidRaw === "string" ? JSON.parse(paidRaw) : paidRaw;
    expect(paid.status).toBe("completed");
  });

  it("records payment.succeeded event once", async () => {
    const bookingId = "NM-event-once";
    addOrder(bookingId, "pi_event_once");

    const encoded = Buffer.from("shop:secret").toString("base64");
    await post(yooEvent({ id: "pi_event_once", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } }), `Basic ${encoded}`);

    const events = mockRedisStore[`booking:payment-events:${bookingId}`] as string[];
    expect(events).toBeDefined();
    expect(events.length).toBe(1);
    expect(JSON.parse(events[0]).type).toBe("payment.succeeded");
  });

  it("rejects payment.succeeded when YooKassa status is not succeeded", async () => {
    const bookingId = "NM-verify-fail";
    addOrder(bookingId, "pi_verify_fail");
    mockVerifyPayment.mockResolvedValueOnce({
      id: "pi_verify_fail",
      status: "canceled",
      paid: false,
      amount: { value: "3500.00", currency: "RUB" },
      metadata: { booking_id: bookingId, patient_email: "patient@test.com" },
    });

    const encoded = Buffer.from("shop:secret").toString("base64");
    const res = await post(yooEvent({ id: "pi_verify_fail", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } }), `Basic ${encoded}`);
    expect(res.status).toBe(400);
  });

  it("is idempotent on duplicate succeeded webhook", async () => {
    const bookingId = "NM-dup-test";
    addOrder(bookingId, "pi_dup");
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({
      status: "completed", telegram: true, emailPatient: true, emailDoctor: true,
    });

    const encoded = Buffer.from("shop:secret").toString("base64");
    const res = await post(yooEvent({ id: "pi_dup", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } }), `Basic ${encoded}`);
    expect(res.status).toBe(200);

    const paid = JSON.parse(mockRedisStore[`paid:${bookingId}`] as string);
    expect(paid.status).toBe("completed");
  });

  it("rejects unauthorized webhook", async () => {
    const res = await post(yooEvent(), "Basic d3Jvbmc6c2VjcmV0");
    expect(res.status).toBe(401);
  });

  it("handles expired expected order gracefully", async () => {
    const bookingId = "NM-no-order";
    const encoded = Buffer.from("shop:secret").toString("base64");
    const res = await post(yooEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } }), `Basic ${encoded}`);
    expect(res.status).toBe(503);
  });
});

describe("Payment webhook — canceled", () => {
  beforeEach(() => {
    setupEnv();
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    vi.clearAllMocks();
  });

  it("processes a valid payment.canceled and frees slot", async () => {
    const bookingId = "NM-cancel-test";
    addDetails(bookingId, "2027-07-01", "11:00");
    mockRedisStore[`booking:2027-07-01:11:00`] = bookingId;
    addOrder(bookingId, "pi_cancel_123");
    mockVerifyPayment.mockResolvedValueOnce(
      lookupVerifyResult("pi_cancel_123", { status: "canceled", paid: false })
    );

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = canceledEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);

    expect(mockRedisStore[`booking:2027-07-01:11:00`]).toBeUndefined();
    expect(mockRedisStore[`cancelled:${bookingId}`]).toBe("pi_cancel_123");
  });

  it("is idempotent on repeat canceled", async () => {
    const bookingId = "NM-cancel-dup";
    addDetails(bookingId, "2027-07-02", "14:00");
    mockRedisStore[`booking:2027-07-02:14:00`] = bookingId;
    addOrder(bookingId, "pi_cancel_dup");
    mockVerifyPayment.mockResolvedValue(
      lookupVerifyResult("pi_cancel_dup", { status: "canceled", paid: false })
    );

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = canceledEvent({ id: "pi_cancel_dup", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res1 = await post(evt, `Basic ${encoded}`);
    expect(res1.status).toBe(200);

    const res2 = await post(evt, `Basic ${encoded}`);
    expect(res2.status).toBe(200);
    expect(mockVerifyPayment).toHaveBeenCalledTimes(1);
  });

  it("does NOT cancel if payment already confirmed", async () => {
    const bookingId = "NM-cancel-paid";
    addDetails(bookingId, "2027-07-03", "15:00");
    mockRedisStore[`booking:2027-07-03:15:00`] = bookingId;
    addOrder(bookingId, "pi_cancel_paid");
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "partial", telegram: true, emailPatient: true, emailDoctor: true });

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = canceledEvent({ id: "pi_cancel_paid", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);

    expect(mockRedisStore[`booking:2027-07-03:15:00`]).toBe(bookingId);
    expect(mockRedisStore[`cancelled:${bookingId}`]).toBeUndefined();
  });

  it("rejects order mismatch on cancel", async () => {
    const bookingId = "NM-cancel-mismatch";
    addDetails(bookingId, "2027-07-04", "10:00");
    mockRedisStore[`booking:2027-07-04:10:00`] = bookingId;
    addOrder(bookingId, "pi_different");

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = canceledEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(503);
    expect(mockRedisStore[`booking:2027-07-04:10:00`]).toBe(bookingId);
  });
});

describe("Payment webhook — refund.succeeded", () => {
  beforeEach(() => {
    setupEnv();
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    vi.clearAllMocks();
  });

  it("processes a valid refund.succeeded", async () => {
    const bookingId = "NM-refund-test";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({
      status: "completed", telegram: true, emailPatient: true, emailDoctor: true,
    });
    addOrder(bookingId, "pi_123");
    mockVerifyPayment.mockResolvedValue(
      lookupVerifyResult("pi_123", { refunds: [{ id: "rf_123", status: "succeeded" }] })
    );

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = refundEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);

    const paid = JSON.parse(mockRedisStore[`paid:${bookingId}`] as string);
    expect(paid.status).toBe("refunded");
    expect(paid.refundPaymentId).toBe("pi_123");
  });

  it("rejects refund if no confirmed payment exists", async () => {
    const bookingId = "NM-refund-no-payment";
    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = refundEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(400);
  });

  it("is idempotent on duplicate refund", async () => {
    const bookingId = "NM-refund-dup";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({
      status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_123",
    });

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = refundEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);
  });

  it("does not release slot on refund", async () => {
    const bookingId = "NM-refund-slot";
    addDetails(bookingId, "2027-07-05", "11:00");
    mockRedisStore[`booking:2027-07-05:11:00`] = bookingId;
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({
      status: "completed", telegram: true, emailPatient: true, emailDoctor: true,
    });
    addOrder(bookingId, "pi_123");
    mockVerifyPayment.mockResolvedValue(
      lookupVerifyResult("pi_123", { refunds: [{ id: "rf_123", status: "succeeded" }] })
    );

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = refundEvent({ metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);

    expect(mockRedisStore[`booking:2027-07-05:11:00`]).toBe(bookingId);
  });
});

describe("Repeat webhook (retry) scenarios", () => {
  beforeEach(() => {
    setupEnv();
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    vi.clearAllMocks();
  });

  it("returns 200 for ignored event types", async () => {
    const res = await post({ event: "payment.waiting_for_capture", object: {} },
      "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(200);
  });

  it("handles repeated succeeded gracefully (legacy paid:1)", async () => {
    const bookingId = "NM-legacy-flag";
    addOrder(bookingId, "pi_legacy");
    mockRedisStore[`paid:${bookingId}`] = "1";
    mockVerifyPayment.mockImplementation(async (pid: string) => lookupVerifyResult(pid));

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = yooEvent({ id: "pi_legacy", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);
  });

  it("returns 200 for refunded then succeeded (no revert)", async () => {
    const bookingId = "NM-no-revert";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({
      status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_ref",
    });
    addOrder(bookingId, "pi_ref");
    mockVerifyPayment.mockImplementation(async (pid: string) => lookupVerifyResult(pid));

    const encoded = Buffer.from("shop:secret").toString("base64");
    const evt = yooEvent({ id: "pi_ref", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
    const res = await post(evt, `Basic ${encoded}`);
    expect(res.status).toBe(200);

    const paid = JSON.parse(mockRedisStore[`paid:${bookingId}`] as string);
    expect(paid.status).toBe("refunded");
  });
});
