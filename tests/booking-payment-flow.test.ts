import { describe, it, expect, vi, beforeEach } from "vitest";

const mockStore: Record<string, unknown> = {};

const { mockRedis } = vi.hoisted(() => {
  return {
    mockRedis: {
      get: vi.fn(async (k: string) => {
        const s = (globalThis as any).__bfMockStore;
        return s ? (s[k] ?? null) : null;
      }),
      set: vi.fn(async (k: string, v: unknown, opts?: any) => {
        const s = (globalThis as any).__bfMockStore;
        if (!s) return "OK";
        if (opts?.nx && s[k] !== undefined) return null;
        s[k] = v;
        return "OK";
      }),
      del: vi.fn(async (k: string) => {
        const s = (globalThis as any).__bfMockStore;
        if (s) delete s[k];
      }),
      lpush: vi.fn(async (key: string, value: string) => {
        const s = (globalThis as any).__bfMockStore;
        if (!s) return 1;
        if (!s[key]) s[key] = [];
        (s[key] as string[]).unshift(value);
        return (s[key] as string[]).length;
      }),
      lrange: vi.fn(async (key: string, start: number, stop: number) => {
        const s = (globalThis as any).__bfMockStore;
        if (!s || !s[key]) return [];
        const arr = s[key] as string[];
        return stop === -1 ? arr.slice(start) : arr.slice(start, stop + 1);
      }),
      incr: vi.fn(async (key: string) => { const s = (globalThis as any).__bfMockStore; if (!s) return 1; const cur = (s[key] as number) || 0; s[key] = cur + 1; return cur + 1; }),
    expire: vi.fn(async () => 1),
    },
  };
});

beforeEach(() => {
  (globalThis as any).__bfMockStore = mockStore;
});

vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function() { return mockRedis; }) }));

vi.mock("@/lib/utils", () => ({ esc: (s: unknown) => String(s ?? "") }));
vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: vi.fn(async () => true),
  sendEmail: vi.fn(async () => true),
}));
vi.mock("@/lib/services", () => ({
  getService: (id: string) => {
    const services: Record<string, any> = {
      nevro: { price: 3500, name: "Неврология" },
      reflex: { price: 4000, name: "Рефлексотерапия" },
    };
    return services[id] || null;
  },
}));
vi.mock("@/lib/validation", () => {
  const { z } = require("zod");
  const phoneUa = z.string().min(10).max(20);
  return {
    parseBody: async (req: any, schema: any) => {
      let json;
      try { json = await req.json(); } catch { return { ok: false, response: new Response("Bad JSON", { status: 400 }) }; }
      const parsed = schema.safeParse(json);
      if (!parsed.success) return { ok: false, response: new Response(parsed.error.issues[0]?.message || "err", { status: 400 }) };
      return { ok: true, data: parsed.data };
    },
    bookingSchema: z.object({
      direction: z.string().min(1).max(100),
      date: z.string().min(1).max(10),
      time: z.string().min(1).max(5),
      symptoms: z.string().max(3000).optional(),
      name: z.string().min(2).max(100),
      phone: phoneUa,
      email: z.string().email().optional().or(z.literal("")),
      consent: z.literal(true),
      website: z.string().optional(),
    }),
    paymentCreateSchema: z.object({
      serviceId: z.string().min(1).max(50),
      returnUrl: z.string().url().optional(),
      bookingId: z.string().min(1).max(64),
      email: z.string().email().optional().or(z.literal("")),
      accessToken: z.string().min(1),
    }),
    honeypotReject: (body: { website?: string }) => {
      if (body.website && body.website.trim().length > 0) {
        return new Response(JSON.stringify({ error: "bot detected" }), { status: 400 });
      }
      return null;
    },
  };
});

vi.mock("@/lib/schedule-store", () => ({
  getSchedule: async () => ({ durationMinutes: 60, days: {}, overrides: [] }),
  getAvailableSlots: async (_redis: unknown, date: string) => ({
    date,
    slots: ["10:00", "11:00", "14:00", "15:00"].map((time) => ({ date, time, available: true })),
  }),
}));

vi.mock("@/lib/booking-security", () => ({
  generateBookingId: () => "NM-" + require("crypto").randomUUID(),
  createBookingAccess: async (redis: any, bookingId: string) => {
    const token = require("crypto").randomUUID();
    const hash = require("crypto").createHash("sha256").update(token).digest("hex");
    await redis.set("token:" + bookingId, hash, { ex: 86400 * 90 });
    return token;
  },
  verifyAccessToken: async (redis: any, bookingId: string, token: string) => {
    const stored = await redis.get("token:" + bookingId);
    if (!stored || typeof stored !== "string") return false;
    const inputHash = require("crypto").createHash("sha256").update(token).digest("hex");
    return inputHash === stored;
  },
  computeSlotTTL: () => 999999,
  checkTestMode: () => {},
}));

vi.mock("@/lib/payment-webhook", () => ({
  buildJitsiLink: (room: string) => "https://meet.jit.si/" + room + "#config.prejoinPageEnabled=false",
  getOrCreateJitsiRoom: async (redis: any, bookingId: string) => {
    const key = `jitsi:${bookingId}`;
    const existing = await redis.get(key);
    if (existing) return existing;
    const room = "guryanova-test-room";
    await redis.set(key, room, { ex: 86400 * 90 });
    return room;
  },
  parseJitsiValue: (raw: unknown) => {
    if (!raw || typeof raw !== "string") return "";
    if (raw.startsWith("https://")) {
      try { return new URL(raw).pathname.replace(/^\//, "").split("#")[0]; } catch { return raw; }
    }
    return raw;
  },
  parsePaymentState: (raw: unknown) => {
    if (!raw || typeof raw !== "string") return null;
    try { return JSON.parse(raw); } catch { return null; }
  },
  isPaidPaymentValue: (raw: unknown) => {
    if (raw === "1") return true;
    if (!raw || typeof raw !== "string") return false;
    try {
      const state = JSON.parse(raw);
      return state?.status === "partial" || state?.status === "completed" || state?.status === "refunded";
    } catch { return false; }
  },
  isPaymentCancelled: async (redis: any, bookingId: string) => {
    const val = await redis.get("cancelled:" + bookingId);
    return val !== null && val !== undefined;
  },
  saveExpectedOrder: async (redis: any, bookingId: string, order: any) => {
    await redis.set("booking:order:" + bookingId, JSON.stringify(order), { ex: 86400 * 90 });
  },
  saveCancelledState: async (redis: any, bookingId: string, paymentId: string) => {
    await redis.set("cancelled:" + bookingId, paymentId, { ex: 86400 * 90 });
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

async function paymentReq(body: Record<string, any>) {
  return (POST as any)(new Request("https://doctorguryanova.ru/api/payment/create", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
}

function statusReq(path: string) {
  return (GET as any)(new Request(new URL(path, "https://doctorguryanova.ru")));
}

import { POST } from "../src/app/api/payment/create/route";
import { GET } from "../src/app/api/payment/status/route";

describe("Payment create", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "false";
    process.env.YOOKASSA_SHOP_ID = "shop";
    process.env.YOOKASSA_SECRET_KEY = "secret";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.SITE_URL = "https://doctorguryanova.ru";
  });

  it("rejects missing access token", async () => {
    const res = await paymentReq({ serviceId: "nevro", bookingId: "NM-123", email: "test@test.com", accessToken: "" });
    expect(res.status).toBe(400);
  });

  it("rejects invalid bookingId token", async () => {
    const res = await paymentReq({ serviceId: "nevro", bookingId: "NM-123", email: "test@test.com", accessToken: "invalid" });
    expect(res.status).toBe(403);
  });

  it("rejects expired booking details", async () => {
    mockStore["token:NM-expired"] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    const res = await paymentReq({ serviceId: "nevro", bookingId: "NM-expired", email: "test@test.com", accessToken: "123456" });
    expect(res.status).toBe(404);
  });

  it("rejects serviceId mismatch", async () => {
    const bookingId = "NM-svc-mismatch";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({ serviceId: "reflex" });
    const res = await paymentReq({ serviceId: "nevro", bookingId, email: "test@test.com", accessToken: "123456" });
    expect(res.status).toBe(400);
  });

  it("creates YooKassa payment and saves expected order", async () => {
    const bookingId = "NM-real-create";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00", email: "test@test.com",
    });

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ id: "pay_real", confirmation: { confirmation_url: "https://yookassa.ru/pay/123" } }),
    }));
    vi.stubGlobal("fetch", mockFetch);

    try {
      const res = await paymentReq({
        serviceId: "nevro",
        bookingId,
        email: "test@test.com",
        accessToken: "123456",
        returnUrl: "https://doctorguryanova.ru/payment/success",
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.paymentUrl).toBe("https://yookassa.ru/pay/123");
      expect(body.paymentId).toBe("pay_real");

      const orderRaw = mockStore[`booking:order:${bookingId}`];
      expect(orderRaw).toBeDefined();
      const order = typeof orderRaw === "string" ? JSON.parse(orderRaw) : orderRaw;
      expect(order.paymentId).toBe("pay_real");

      const requestBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body));
      expect(requestBody).not.toHaveProperty("receipt");
      expect(requestBody).not.toHaveProperty("vat_code");

      const events = mockStore[`booking:payment-events:${bookingId}`] as string[];
      expect(events).toHaveLength(1);
      expect(JSON.parse(events[0])).toMatchObject({
        type: "payment.created",
        paymentId: "pay_real",
        amount: "3500.00",
        currency: "RUB",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects YooKassa error response", async () => {
    const bookingId = "NM-error-create";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00", email: "test@test.com",
    });

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: false,
      status: 400,
      json: async () => ({ description: "Недостаточно средств" }),
    }));
    vi.stubGlobal("fetch", mockFetch);

    try {
      const res = await paymentReq({
        serviceId: "nevro",
        bookingId,
        email: "test@test.com",
        accessToken: "123456",
        returnUrl: "https://doctorguryanova.ru/payment/success",
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("Недостаточно средств");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects booking with cancelled marker", async () => {
    const bookingId = "NM-cancelled-flow";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-08-01", time: "11:00", email: "test@test.com",
    });
    mockStore[`cancelled:${bookingId}`] = "pi_cancelled_old";

    const res = await paymentReq({
      serviceId: "nevro",
      bookingId,
      email: "test@test.com",
      accessToken: "123456",
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("отменён");
  });

  it("rejects YooKassa returned canceled payment", async () => {
    const bookingId = "NM-cancelled-yoo";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-08-02", time: "14:00", email: "test@test.com",
    });

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        id: "pay_cancelled",
        status: "canceled",
        description: "Payment already canceled",
      }),
    }));
    vi.stubGlobal("fetch", mockFetch);

    try {
      const res = await paymentReq({
        serviceId: "nevro",
        bookingId,
        email: "test@test.com",
        accessToken: "123456",
        returnUrl: "https://doctorguryanova.ru/payment/success",
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("отменён");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("Payment status", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.SITE_URL = "https://doctorguryanova.ru";
  });

  it("rejects an unknown bookingId or invalid access token", async () => {
    const res = await statusReq("/api/payment/status?bookingId=NM-unknown&accessToken=123");
    expect(res.status).toBe(403);
  });

  it("rejects invalid bookingId format", async () => {
    const res = await statusReq("/api/payment/status?bookingId=bad-id&accessToken=123");
    expect(res.status).toBe(400);
  });

  it("requires an access token", async () => {
    const res = await statusReq("/api/payment/status?bookingId=NM-unknown");
    expect(res.status).toBe(400);
  });

  it("returns paid with jitsiLink for confirmed payment", async () => {
    const bookingId = "NM-paid-status";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`paid:${bookingId}`] = JSON.stringify({ status: "completed" });
    mockStore[`jitsi:${bookingId}`] = "guryanova-test-room";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("paid");
    expect(body.jitsiLink).toContain("guryanova-test-room");
  });

  it("returns refunded for refunded booking", async () => {
    const bookingId = "NM-refunded-status";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`paid:${bookingId}`] = JSON.stringify({
      status: "refunded", refundedAt: new Date().toISOString(), refundPaymentId: "pi_refund",
    });

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("refunded");
    expect(body.jitsiLink).toBeUndefined();
  });

  it("returns cancelled for cancelled booking", async () => {
    const bookingId = "NM-cancelled-status";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`cancelled:${bookingId}`] = "pi_cancelled";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("cancelled");
  });

  it("status route handles legacy full-URL Jitsi value", async () => {
    const bookingId = "NM-jitsi-legacy";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`paid:${bookingId}`] = JSON.stringify({ status: "completed" });
    mockStore[`jitsi:${bookingId}`] = "https://meet.jit.si/guryanova-old-room#config";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("paid");
    expect(body.jitsiLink).toContain("guryanova-old-room");
  });
});

describe("Idempotence-Key", () => {
  it("payment create uses bookingId as idempotence key", async () => {
    process.env.TEST_MODE = "false";
    process.env.YOOKASSA_SHOP_ID = "shop";
    process.env.YOOKASSA_SECRET_KEY = "secret";

    const bookingId = "NM-idemp-test";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00", email: "test@test.com",
    });

    const mockFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ id: "pay_123", confirmation: { confirmation_url: "https://yookassa.ru/pay" } }),
    }));
    vi.stubGlobal("fetch", mockFetch);

    try {
      await paymentReq({
        serviceId: "nevro",
        bookingId,
        email: "test@test.com",
        accessToken: "123456",
        returnUrl: "https://doctorguryanova.ru/payment/success",
      });

      expect(mockFetch).toHaveBeenCalled();
      const callArgs = mockFetch.mock.calls[0];
      expect(callArgs).toBeDefined();
      const init = callArgs?.[1];
      const headers = init?.headers as Record<string, string>;
      expect(headers["Idempotence-Key"]).toBe(bookingId);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
