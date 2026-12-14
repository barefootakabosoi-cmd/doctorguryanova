import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRedisStore: Record<string, unknown> = {};

function lookupVerifyResult(paymentId: string, overrides?: Partial<any>): any {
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
    metadata: { booking_id: "NM-refund-booking", patient_email: "patient@test.com" },
    ...overrides,
  };
}

const { mockRedis, mockVerifyPayment } = vi.hoisted(() => ({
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
  mockVerifyPayment: vi.fn(async (paymentId: string) => lookupVerifyResult(paymentId)),
}));

beforeEach(() => {
  (globalThis as any).__mockRedisStore = mockRedisStore;
  vi.clearAllMocks();
  process.env.TEST_MODE = "false";
  process.env.YOOKASSA_SHOP_ID = "shop";
  process.env.YOOKASSA_SECRET_KEY = "secret";
  process.env.KV_REST_API_URL = "https://redis.example.com";
  process.env.SITE_URL = "https://doctorguryanova.ru";
});

vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function() { return mockRedis; }) }));
vi.mock("@/lib/utils", () => ({ esc: (s: unknown) => String(s ?? "") }));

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
  verifyYooKassaPayment: async (paymentId: string, shopId: string, secretKey: string) => mockVerifyPayment(paymentId),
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
    if (owner === bookingId) { await redis.del(slotKey); return true; }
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
  hasEvent: async (redis: any, bookingId: string, eventType: string) => recordedEvents(bookingId).has(eventType),
  addPaymentEvent: async (redis: any, bookingId: string, event: any) => {
    const key = `booking:payment-events:${bookingId}`;
    await redis.lpush(key, JSON.stringify(event));
    await redis.expire(key, 86400 * 90);
  },
  saveRefundState: async (redis: any, bookingId: string, paymentId: string, amount: string, currency: string) => {
    await redis.set(`paid:${bookingId}`, JSON.stringify({
      status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: paymentId,
    }), { ex: 86400 * 90 });
    const key = `booking:payment-events:${bookingId}`;
    await redis.lpush(key, JSON.stringify({ type: "refund.succeeded", paymentId, amount, currency, timestamp: new Date().toISOString() }));
    await redis.expire(key, 86400 * 90);
  },
  getPaymentEvents: async (redis: any, bookingId: string) => {
    const raw = await redis.lrange(`booking:payment-events:${bookingId}`, 0, -1);
    const events: any[] = [];
    for (const s of raw) {
      try {
        const p = JSON.parse(s);
        if (p && typeof p.type === "string") events.push(p);
      } catch {}
    }
    return events;
  },
}));

vi.mock("@/lib/notify", () => ({ sendTelegramMessage: vi.fn(async () => true), sendEmail: vi.fn(async () => true) }));

import { POST } from "../src/app/api/payment/webhook/route";

function refundEvent(overrides: Record<string, any> = {}) {
  return {
    event: "refund.succeeded",
    object: { id: "rf_001", payment_id: "pi_001", status: "succeeded", amount: { value: "3500.00", currency: "RUB" },
      metadata: { booking_id: "NM-refund-booking", patient_email: "patient@test.com" }, ...overrides },
  };
}

async function post(body: any, auth?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (auth) headers["authorization"] = auth;
  return (POST as any)(new Request("https://doctorguryanova.ru/api/payment/webhook", { method: "POST", headers, body: JSON.stringify(body) }));
}

function addOrder(bookingId: string, paymentId: string) {
  mockRedisStore[`booking:order:${bookingId}`] = JSON.stringify({
    bookingId, paymentId, serviceId: "nevro", amount: 3500, currency: "RUB",
    email: "patient@test.com", createdAt: new Date().toISOString(),
  });
}

describe("Refund.succeeded — dedicated tests", () => {
  beforeEach(() => {
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    vi.clearAllMocks();
  });

  it("refunds a completed payment and records event history", async () => {
    const bookingId = "NM-refund-history";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "completed", telegram: true, emailPatient: true, emailDoctor: true });
    addOrder(bookingId, "pi_001");
    mockVerifyPayment.mockResolvedValue(lookupVerifyResult("pi_001", { refunds: [{ id: "rf_001", status: "succeeded" }] }));

    const res = await post(refundEvent({ metadata: { booking_id: bookingId } }), "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(200);

    const paid = JSON.parse(mockRedisStore[`paid:${bookingId}`] as string);
    expect(paid.status).toBe("refunded");

    const events = await (await import("../src/lib/payment-webhook")).getPaymentEvents(mockRedis as any, bookingId);
    const refundEvts = events.filter((e: any) => e.type === "refund.succeeded");
    expect(refundEvts.length).toBe(1);
    expect(refundEvts[0]).not.toHaveProperty("patient_email");
  });

  it("refunded booking status route returns refunded", async () => {
    const bookingId = "NM-refund-status";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_001" });
    mockRedisStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";

    const { GET } = await import("../src/app/api/payment/status/route");
    const url = new URL(`https://doctorguryanova.ru/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const res = await (GET as any)(new Request(url));
    const body = await res.json();
    expect(body.status).toBe("refunded");
  });

  it("cannot refund a cancelled booking", async () => {
    const bookingId = "NM-refund-cancelled";
    mockRedisStore[`cancelled:${bookingId}`] = "pi_cancelled";
    const res = await post(refundEvent({ metadata: { booking_id: bookingId } }), "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(400);
  });

  it("cannot refund a booking that never paid", async () => {
    const bookingId = "NM-refund-never-paid";
    addOrder(bookingId, "pi_never");
    const res = await post(refundEvent({ metadata: { booking_id: bookingId } }), "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(400);
  });

  it("idempotent on duplicate refund", async () => {
    const bookingId = "NM-refund-dup";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_001" });
    const res = await post(refundEvent({ metadata: { booking_id: bookingId } }), "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(200);
  });

  it("does not allow succeeded webhook after refund to revert status", async () => {
    const bookingId = "NM-no-revert";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_ref" });
    addOrder(bookingId, "pi_ref");
    mockVerifyPayment.mockImplementation(async (pid: string) => lookupVerifyResult(pid));

    const sucEvent = { event: "payment.succeeded", object: { id: "pi_ref", status: "succeeded", amount: { value: "3500.00" }, description: "Неврология", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } } };
    const res = await post(sucEvent, "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(200);

    const paid = JSON.parse(mockRedisStore[`paid:${bookingId}`] as string);
    expect(paid.status).toBe("refunded");
  });

  it("rejects refund when YooKassa original payment has paid=false", async () => {
    const bookingId = "NM-paid-false";
    mockRedisStore[`paid:${bookingId}`] = JSON.stringify({ status: "completed", telegram: true, emailPatient: true, emailDoctor: true });
    addOrder(bookingId, "pi_false");
    mockVerifyPayment.mockResolvedValueOnce(lookupVerifyResult("pi_false", { paid: false }));

    const res = await post(refundEvent({ payment_id: "pi_false", id: "rf_false", metadata: { booking_id: bookingId } }), "Basic " + Buffer.from("shop:secret").toString("base64"));
    expect(res.status).toBe(503);
  });
});

describe("getPaymentEvents safety", () => {
  it("skips malformed JSON entries", async () => {
    const { getPaymentEvents } = await import("../src/lib/payment-webhook");
    const bookingId = "NM-malformed";
    mockRedisStore[`booking:payment-events:${bookingId}`] = [
      '{"type":"payment.succeeded","paymentId":"p1"}',
      "bad-json",
      '{"type":"refund.succeeded","paymentId":"p2"}',
      "{corrupt",
    ];
    const events = await getPaymentEvents(mockRedis as any, bookingId);
    expect(events.length).toBe(2);
    expect(events[0].type).toBe("payment.succeeded");
    expect(events[1].type).toBe("refund.succeeded");
  });
});
