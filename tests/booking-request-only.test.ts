import { describe, it, expect, vi, beforeEach } from "vitest";

const mockStore: Record<string, unknown> = {};

const { mockRedis } = vi.hoisted(() => {
  return {
    mockRedis: {
      get: vi.fn(async (k: string) => {
        const s = (globalThis as any).__brMockStore;
        return s ? (s[k] ?? null) : null;
      }),
      set: vi.fn(async (k: string, v: unknown, opts?: any) => {
        const s = (globalThis as any).__brMockStore;
        if (!s) return "OK";
        if (opts?.nx && s[k] !== undefined) return null;
        s[k] = v;
        return "OK";
      }),
      del: vi.fn(async (k: string) => {
        const s = (globalThis as any).__brMockStore;
        if (s) delete s[k];
      }),
    },
  };
});

beforeEach(() => {
  (globalThis as any).__brMockStore = mockStore;
  Object.keys(mockStore).forEach((k) => delete mockStore[k]);
  vi.clearAllMocks();
});

vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function() { return mockRedis; }) }));

vi.mock("@/lib/utils", () => ({ esc: (s: unknown) => String(s ?? "") }));
vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: vi.fn(async () => true),
  sendEmail: vi.fn(async () => true),
}));
vi.mock("@/lib/schedule-store", () => ({
  getSchedule: async () => ({ durationMinutes: 60, days: {}, overrides: [] }),
  getAvailableSlots: async (_redis: unknown, date: string) => ({
    date,
    slots: ["2100-06-15", "2100-06-20", "2100-06-21"].includes(date)
      ? ["09:00", "10:00", "11:00", "14:00", "15:00", "16:00"].map((time) => ({ date, time, available: true }))
      : [],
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
  computeSlotTTL: () => 999999,
  checkTestMode: () => {},
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 4 })),
  clientIp: () => "127.0.0.1",
  hashIP: (ip: string) => ip,
}));
vi.mock("@/lib/validation", () => {
  const { z } = require("zod");
  const phoneUa = z
    .string()
    .min(10)
    .max(20)
    .refine((val: string) => val.replace(/\D/g, "").length >= 10, {
      message: "min 10 digits",
    });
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
    honeypotReject: (body: { website?: string }) => {
      if (body.website && body.website.trim().length > 0) {
        return new Response(JSON.stringify({ error: "bot detected" }), { status: 400 });
      }
      return null;
    },
  };
});

import { sendTelegramMessage, sendEmail } from "@/lib/notify";
import { POST as bookingPOST } from "../src/app/api/booking/route";

function bookingReq(body: any): Promise<Response> {
  return bookingPOST({ json: async () => body, headers: { get: () => null } } as any);
}

describe("Request-only (TEST_MODE=true)", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("returns requestOnly:true without creating slot or accessToken", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      reason: "Головные боли",
      complaints: "Болит голова",
      name: "Ivan",
      phone: "+7 (999) 123-45-67",
      consent: true,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.requestOnly).toBe(true);
    expect(body.id).toMatch(/^RQ-/);
    expect(mockStore["booking:2100-06-15:10:00"]).toBeUndefined();
    const tokenKeys = Object.keys(mockStore).filter((k) => k.startsWith("token:"));
    expect(tokenKeys).toHaveLength(0);
    expect(mockStore[`request:details:${body.id}`]).toBeDefined();

    const telegramText = vi.mocked(sendTelegramMessage).mock.calls[0]?.[0] || "";
    const emailHtml = vi.mocked(sendEmail).mock.calls[0]?.[0]?.html || "";
    expect(telegramText).toContain("\\n");
    expect(telegramText).toContain(body.id);
    expect(telegramText).not.toContain("Ivan");
    expect(telegramText).not.toContain("+7");
    expect(emailHtml).toContain(body.id);
    expect(emailHtml).not.toContain("Ivan");
    expect(emailHtml).not.toContain("+7");
  });

  it("does not return accessToken in request-only mode", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "11:00",
      reason: "Головные боли",
      complaints: "Болит голова",
      name: "Petr",
      phone: "+7 (999) 111-22-33",
      consent: true,
    });
    const body = await res.json();
    expect(body.requestOnly).toBe(true);
    expect(body.accessToken).toBeUndefined();
  });
});

describe("Both notifications undelivered", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("TEST_MODE: 502 if both channels failed", async () => {
    vi.mocked(sendTelegramMessage).mockResolvedValue(false);
    vi.mocked(sendEmail).mockResolvedValue(false);

    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      email: "patient@example.com",
      consent: true,
    });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).not.toHaveProperty("requestOnly");
    expect(body.error).toBeDefined();
    expect(Object.keys(mockStore).some((key) => key.startsWith("request:details:RQ-"))).toBe(true);
  });

  it("TEST_MODE: at least one channel delivered -> accepted", async () => {
    vi.mocked(sendTelegramMessage).mockResolvedValue(false);
    vi.mocked(sendEmail).mockResolvedValue(true);

    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      consent: true,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.requestOnly).toBe(true);
  });
});

describe("LIVE: notification failures", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "false";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("LIVE: both undelivered -> 502 and rollback slot/token", async () => {
    vi.mocked(sendTelegramMessage).mockResolvedValue(false);
    vi.mocked(sendEmail).mockResolvedValue(false);

    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      email: "patient@example.com",
      consent: true,
    });
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).not.toHaveProperty("success");
    expect(mockStore["booking:2100-06-15:10:00"]).toBeUndefined();
    expect(Object.keys(mockStore).some((key) => key.startsWith("request:details:NM-"))).toBe(false);
  });

  it("LIVE: at least one delivered -> booking created with slot + token", async () => {
    vi.mocked(sendTelegramMessage).mockResolvedValue(true);
    vi.mocked(sendEmail).mockResolvedValue(false);

    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      email: "patient@example.com",
      consent: true,
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(mockStore["booking:2100-06-15:10:00"]).toBe(body.id);
    expect(mockStore["token:" + body.id]).toBeDefined();
    expect(mockStore["request:details:" + body.id]).toBeDefined();
  });

  it("LIVE: requires email before reserving a slot", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      consent: true,
    });
    expect(res.status).toBe(400);
    expect(mockStore["booking:2100-06-15:10:00"]).toBeUndefined();
  });
});

describe("Honeypot", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("rejects non-empty website before data creation", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Bot",
      phone: "+79991234567",
      consent: true,
      website: "http://spam.ru",
    });
    expect(res.status).toBe(400);
    expect(mockStore["booking:2100-06-15:10:00"]).toBeUndefined();
  });
});

describe("Phone validation", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("rejects phone with fewer than 10 digits", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2100-06-15",
      time: "10:00",
      name: "Test",
      phone: "+7 (999) 123",
      consent: true,
    });
    expect(res.status).toBe(400);
  });
});

describe("Past date rejection", () => {
  beforeEach(() => {
    process.env.TEST_MODE = "true";
    process.env.KV_REST_API_URL = "https://redis.example.com";
  });

  it("rejects past date", async () => {
    const res = await bookingReq({
      direction: "nevro",
      date: "2020-01-01",
      time: "10:00",
      name: "Ivan",
      phone: "+79991234567",
      consent: true,
    });
    expect(res.status).toBe(400);
  });
});
