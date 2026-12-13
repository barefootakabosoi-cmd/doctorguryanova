import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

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
    if (typeof raw !== "string") return null;
    try { return JSON.parse(raw); } catch { return null; }
  },
  isPaidPaymentValue: (raw: unknown) => {
    if (raw === "1") return true;
    if (typeof raw !== "string") return false;
    try {
      const state = JSON.parse(raw);
      return state.status === "partial" || state.status === "completed";
    } catch { return false; }
  },
  isPaymentCancelled: async (redis: any, bookingId: string) => {
    const val = await redis.get("cancelled:" + bookingId);
    return val !== null && val !== undefined;
  },
  saveExpectedOrder: async (redis: any, bookingId: string, order: any) => {
    await redis.set("booking:order:" + bookingId, JSON.stringify(order), { ex: 86400 * 90 });
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 4 })),
  clientIp: () => "127.0.0.1",
  hashIP: (ip: string) => ip,
}));

import { POST as bookingPOST } from "../src/app/api/booking/route";
import { POST as paymentCreatePOST } from "../src/app/api/payment/create/route";
import { GET as paymentStatusGET } from "../src/app/api/payment/status/route";

function bookingReq(body: any): Promise<Response> {
  return bookingPOST({ json: async () => body, headers: { get: () => null } } as any);
}

function paymentReq(body: any): Promise<Response> {
  return paymentCreatePOST({ json: async () => body, headers: { get: () => null } } as any);
}

function statusReq(url: string): Promise<Response> {
  return paymentStatusGET({ nextUrl: new URL(url, "http://localhost") } as any);
}

describe("concurrent booking", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "false";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.TELEGRAM_BOT_TOKEN = "bot";
    process.env.TELEGRAM_CHAT_ID = "chat";
  });

  it("two simultaneous POST on same slot: one 200, one 409", async () => {
    const body = {
      direction: "nevro",
      date: "2027-05-15",
      time: "14:00",
      name: "Иван",
      phone: "+79991234567",
      email: "ivan@test.com",
      consent: true,
    };

    const [r1, r2] = await Promise.all([bookingReq(body), bookingReq(body)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const okBody = r1.status === 200 ? await r1.json() : await r2.json();
    const failBody = r1.status === 409 ? await r1.json() : await r2.json();

    if (r1.status === 200) {
      expect(okBody.accessToken).toBeTruthy();
      expect(okBody.id).toMatch(/^NM-/);
      expect(failBody.error).toContain("занято");
    } else {
      expect(okBody.accessToken).toBeTruthy();
      expect(okBody.id).toMatch(/^NM-/);
      expect(failBody.error).toContain("занято");
    }
  });
});

describe("booking rollback", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "false";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.TELEGRAM_BOT_TOKEN = "bot";
    process.env.TELEGRAM_CHAT_ID = "chat";
  });

  it("rolls back slot key when createBookingAccess fails", async () => {
    mockRedis.set.mockImplementation(async (k: string, v: unknown, opts?: any) => {
      if (k.startsWith("token:")) throw new Error("Redis fail");
      const s = (globalThis as any).__bfMockStore;
      if (opts?.nx && s[k] !== undefined) return null;
      s[k] = v;
      return "OK";
    });

    const body = {
      direction: "nevro",
      date: "2027-06-01",
      time: "10:00",
      name: "Пётр",
      phone: "+79990001122",
      consent: true,
    };

    const res = await bookingReq(body);
    expect(res.status).toBe(500);
    const slotKey = "booking:2027-06-01:10:00";
    expect(mockStore[slotKey]).toBeUndefined();
  });
});

describe("payment serviceId verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.SITE_URL = "https://doctorguryanova.ru";
  });

  it("rejects mismatched serviceId", async () => {
    const bookingId = "NM-booking-svc-test";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00",
    });

    const accessToken = "123456";
    const res = await paymentReq({
      serviceId: "reflex",
      bookingId,
      email: "test@test.com",
      accessToken,
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Услуга не соответствует");
  });

  it("accepts matching serviceId", async () => {
    const bookingId = "NM-booking-svc-match";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00",
      email: "test@test.com",
    });

    const res = await paymentReq({
      serviceId: "nevro",
      bookingId,
      email: "test@test.com",
      accessToken: "123456",
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(200);
  });

  it("rejects payment when booking details are missing", async () => {
    const bookingId = "NM-legacy-booking";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";

    const res = await paymentReq({
      serviceId: "reflex",
      bookingId,
      email: "test@test.com",
      accessToken: "123456",
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(404);
  });

  it("rejects email mismatch with booking details", async () => {
    const bookingId = "NM-email-mismatch";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00",
      email: "original@test.com",
    });

    const res = await paymentReq({
      serviceId: "nevro",
      bookingId,
      email: "different@test.com",
      accessToken: "123456",
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Email не соответствует");
  });

  it("rejects payment when booking has no email", async () => {
    const bookingId = "NM-no-email-booking";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-07-01", time: "11:00",
    });

    const res = await paymentReq({
      serviceId: "nevro",
      bookingId,
      email: "test@test.com",
      accessToken: "123456",
      returnUrl: "https://doctorguryanova.ru/payment/success",
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Email отсутствует");
  });
});

describe("Jitsi storage unification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.SITE_URL = "https://doctorguryanova.ru";
  });

  it("status route does not treat test mode marker as real payment", async () => {
    const bookingId = "NM-jitsi-room-test";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`paid:${bookingId}`] = "true";
    mockStore[`jitsi:${bookingId}`] = "guryanova-test-room";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("pending");
    expect(body.jitsiLink).toBeUndefined();
  });

  it("status route returns full URL via buildJitsiLink from room name", async () => {
    const bookingId = "NM-jitsi-room-test";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`paid:${bookingId}`] = JSON.stringify({ status: "partial" });
    mockStore[`jitsi:${bookingId}`] = "guryanova-test-room";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("paid");
    expect(body.jitsiLink).toContain("guryanova-test-room");
    expect(body.jitsiLink).toContain("prejoinPageEnabled=false");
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

describe("Canceled payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.TEST_MODE = "false";
    process.env.YOOKASSA_SHOP_ID = "shop";
    process.env.YOOKASSA_SECRET_KEY = "secret";
    process.env.KV_REST_API_URL = "https://redis.example.com";
    process.env.SITE_URL = "https://doctorguryanova.ru";
  });

  it("payment create rejects booking with cancelled marker", async () => {
    const bookingId = "NM-cancelled-create";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`booking:details:${bookingId}`] = JSON.stringify({
      serviceId: "nevro", date: "2027-08-01", time: "11:00", email: "test@test.com",
    });
    // Mark as cancelled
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

  it("payment create rejects YooKassa returned canceled payment", async () => {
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

  it("status route returns cancelled for cancelled booking", async () => {
    const bookingId = "NM-cancelled-status";
    mockStore[`token:${bookingId}`] = "8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92";
    mockStore[`cancelled:${bookingId}`] = "pi_cancelled";

    const res = await statusReq(`/api/payment/status?bookingId=${bookingId}&accessToken=123456`);
    const body = await res.json();
    expect(body.status).toBe("cancelled");
  });
});
