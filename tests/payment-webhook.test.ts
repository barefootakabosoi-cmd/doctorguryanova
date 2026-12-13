import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const mockRedisStore: Record<string, unknown> = {};

const { mockRedis, mockTelegram, mockEmail, mockVerifyPayment } = vi.hoisted(() => {
  let store: Record<string, unknown>;
  return {
    mockRedis: {
      get: vi.fn(async (key: string) => {
        return (globalThis as any).__mockRedisStore?.[key] ?? null;
      }),
      set: vi.fn(async (key: string, value: unknown, opts?: any) => {
        const s = (globalThis as any).__mockRedisStore;
        if (!s) return "OK";
        if (opts?.nx && s[key] !== undefined) return null;
        s[key] = value;
        return "OK";
      }),
      del: vi.fn(async (key: string) => { delete (globalThis as any).__mockRedisStore?.[key]; }),
    },
    mockTelegram: vi.fn(async () => true),
    mockEmail: vi.fn(async () => true),
    mockVerifyPayment: vi.fn(async (paymentId: string) => {
      return {
        id: paymentId,
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      };
    }),
  };
});

beforeEach(() => {
  (globalThis as any).__mockRedisStore = mockRedisStore;
});

vi.mock("@upstash/redis", () => ({
  Redis: vi.fn(function() { return mockRedis; }),
}));

vi.mock("@/lib/utils", () => ({
  esc: (s: unknown) => String(s ?? ""),
}));

vi.mock("@/lib/payment-webhook", () => ({
  buildJitsiLink: (room: string) => "https://meet.jit.si/" + room + "#config",
  getOrCreateJitsiRoom: async (redis: any, bookingId: string) => {
    const key = "jitsi:" + bookingId;
    const saved = await redis.get(key);
    if (saved) return saved;
    const room = "guryanova-test-room";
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
    if (typeof raw !== "string") return false;
    try {
      const state = JSON.parse(raw);
      return state?.status === "partial" || state?.status === "completed";
    } catch { return false; }
  },
}));

vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: (...args: any[]) => (mockTelegram as any)(...args),
  sendEmail: (...args: any[]) => (mockEmail as any)(...args),
}));

import { POST } from "../src/app/api/payment/webhook/route";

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
      metadata: { booking_id: "NM-cancel-test", patient_email: "patient@test.com" },
      ...overrides,
    },
  };
}

function post(body: any, auth?: string): Promise<Response> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (auth) headers["authorization"] = auth;
  return POST({ json: async () => body, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null } } as any);
}

describe("payment webhook route", () => {
  const ORIG = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.keys(mockRedisStore).forEach((k) => delete mockRedisStore[k]);
    process.env = {
      ...ORIG,
      TEST_MODE: "true",
      TELEGRAM_BOT_TOKEN: "bot123",
      TELEGRAM_CHAT_ID: "-100123",
      KV_REST_API_URL: "https://redis.example.com",
    };
    mockTelegram.mockResolvedValue(true);
    mockEmail.mockResolvedValue(true);
  });

  afterEach(() => {
    process.env = ORIG;
  });

  describe("auth", () => {
    it("returns 401 without auth in non-test mode", async () => {
      process.env.TEST_MODE = "false";
      process.env.YOOKASSA_SHOP_ID = "shop";
      process.env.YOOKASSA_SECRET_KEY = "secret";
      const res = await post(yooEvent());
      expect(res.status).toBe(401);
    });

    it("accepts valid auth in non-test mode", async () => {
      process.env.TEST_MODE = "false";
      process.env.YOOKASSA_SHOP_ID = "shop";
      process.env.YOOKASSA_SECRET_KEY = "secret";
      mockRedisStore["booking:order:NM-test-booking"] = JSON.stringify({
        bookingId: "NM-test-booking",
        paymentId: "pi_123",
        serviceId: "nevro",
        amount: 3500,
        currency: "RUB",
        email: "patient@test.com",
        createdAt: new Date().toISOString(),
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(200);
    });

    it("skips auth in test mode", async () => {
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
    });

    it("returns 503 before side effects when test mode is enabled in production", async () => {
      process.env.VERCEL_ENV = "production";
      process.env.TEST_MODE = "true";

      const res = await post(yooEvent());

      expect(res.status).toBe(503);
      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).not.toHaveBeenCalled();
    });

    it("returns 503 before side effects in preview", async () => {
      process.env.VERCEL_ENV = "preview";

      const res = await post(yooEvent());

      expect(res.status).toBe(503);
      expect(mockRedis.get).not.toHaveBeenCalled();
      expect(mockRedis.set).not.toHaveBeenCalled();
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).not.toHaveBeenCalled();
    });
  });

  describe("event filtering", () => {
    it("returns 200 for non-succeeded events without processing", async () => {
      const res = await post({ event: "payment.waiting_for_capture", object: { status: "waiting_for_capture" } });
      expect(res.status).toBe(200);
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).not.toHaveBeenCalled();
    });
  });

  describe("happy path", () => {
    it("first call processes all steps and returns 200", async () => {
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
      expect(mockTelegram).toHaveBeenCalledTimes(1);
      expect(mockEmail).toHaveBeenCalledTimes(2);
      const state = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state.status).toBe("completed");
      expect(state.telegram).toBe(true);
      expect(state.emailPatient).toBe(true);
      expect(state.emailDoctor).toBe(true);
      expect(state.jitsiRoom).toBe("guryanova-test-room");
      expect(mockRedisStore["processing:NM-test-booking"]).toBeUndefined();
    });

    it("duplicate completed webhook returns 200 with no side effects", async () => {
      mockRedisStore["paid:NM-test-booking"] = JSON.stringify({
        status: "completed", telegram: true, emailPatient: true, emailDoctor: true, jitsiRoom: "r",
      });
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).not.toHaveBeenCalled();
    });

    it("legacy '1' format returns 200 with no re-processing", async () => {
      mockRedisStore["paid:NM-test-booking"] = "1";
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).not.toHaveBeenCalled();
    });

    it("legacy 'true' format is processed as real payment (not skipped)", async () => {
      mockRedisStore["paid:NM-test-booking"] = "true";
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
      expect(mockTelegram).toHaveBeenCalledTimes(1);
      expect(mockEmail).toHaveBeenCalledTimes(2);
      const state = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state.status).toBe("completed");
    });
  });

  describe("retry semantics", () => {
    it("Telegram false returns 503 and a later retry completes all steps", async () => {
      mockTelegram.mockResolvedValueOnce(false);
      const res1 = await post(yooEvent());
      expect(res1.status).toBe(503);
      const state1 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state1.status).toBe("partial");
      expect(state1.telegram).toBe(false);
      expect(state1.emailPatient).toBe(true);
      expect(state1.emailDoctor).toBe(true);
      expect(mockEmail).toHaveBeenCalledTimes(2);

      mockTelegram.mockResolvedValueOnce(true);
      const res2 = await post(yooEvent({ id: "pi_456" }));
      expect(res2.status).toBe(200);
      expect(mockTelegram).toHaveBeenCalledTimes(2);
      expect(mockEmail).toHaveBeenCalledTimes(2);
      const state2 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state2.status).toBe("completed");
      expect(state2.telegram).toBe(true);
      expect(state2.emailPatient).toBe(true);
      expect(state2.emailDoctor).toBe(true);
    });

    it("patient email false returns 503, resume without re-doing Telegram", async () => {
      mockEmail.mockResolvedValueOnce(false);
      const res1 = await post(yooEvent());
      expect(res1.status).toBe(503);
      const state1 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state1.telegram).toBe(true);
      expect(state1.emailPatient).toBe(false);
      expect(mockTelegram).toHaveBeenCalledTimes(1);

      mockEmail.mockResolvedValueOnce(true);
      const res2 = await post(yooEvent({ id: "pi_456" }));
      expect(res2.status).toBe(200);
      expect(mockTelegram).toHaveBeenCalledTimes(1);
      expect(mockEmail).toHaveBeenCalledTimes(3);
    });

    it("doctor email false returns 503, resume without re-doing earlier steps", async () => {
      mockEmail.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
      const res1 = await post(yooEvent());
      expect(res1.status).toBe(503);
      const state1 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state1.telegram).toBe(true);
      expect(state1.emailPatient).toBe(true);
      expect(state1.emailDoctor).toBe(false);

      mockEmail.mockResolvedValue(true);
      const res2 = await post(yooEvent({ id: "pi_456" }));
      expect(res2.status).toBe(200);
      expect(mockTelegram).toHaveBeenCalledTimes(1);
      expect(mockEmail).toHaveBeenCalledTimes(3);
    });

    it("Jitsi room is stable across retries", async () => {
      mockTelegram.mockResolvedValueOnce(false);
      await post(yooEvent());
      const state1 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);

      mockTelegram.mockResolvedValueOnce(true);
      await post(yooEvent({ id: "pi_456" }));
      const state2 = JSON.parse(mockRedisStore["paid:NM-test-booking"] as string);
      expect(state2.jitsiRoom).toBe(state1.jitsiRoom);
    });
  });

  describe("failure codes", () => {
    it("Redis get failure returns 503", async () => {
      mockRedis.get.mockRejectedValueOnce(new Error("Redis down"));
      const res = await post(yooEvent());
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toBe("30");
    });

    it("Redis set failure on state save returns 503", async () => {
      mockRedis.set.mockRejectedValueOnce(new Error("Redis down"));
      const res = await post(yooEvent());
      expect(res.status).toBe(503);
    });

    it("lock not acquired returns 503", async () => {
      mockRedisStore["processing:NM-test-booking"] = "1";
      const res = await post(yooEvent());
      expect(res.status).toBe(503);
      expect(res.headers.get("Retry-After")).toBe("30");
    });

    it("Telegram not configured skips Telegram but still delivers emails", async () => {
      delete process.env.TELEGRAM_BOT_TOKEN;
      const res = await post(yooEvent());
      expect(res.status).toBe(200);
      expect(mockTelegram).not.toHaveBeenCalled();
      expect(mockEmail).toHaveBeenCalledTimes(2);
    });
  });

  describe("live mode verification (non-test)", () => {
    beforeEach(() => {
      process.env.TEST_MODE = "false";
      process.env.YOOKASSA_SHOP_ID = "shop";
      process.env.YOOKASSA_SECRET_KEY = "secret";
      mockRedisStore["booking:order:NM-test-booking"] = JSON.stringify({
        bookingId: "NM-test-booking",
        paymentId: "pi_123",
        serviceId: "nevro",
        amount: 3500,
        currency: "RUB",
        email: "patient@test.com",
        createdAt: new Date().toISOString(),
      });
    });

    it("passes verification and processes payment", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(200);
    });

    it("rejects amount mismatch", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3000.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("Amount or currency mismatch");
    });

    it("rejects booking ID mismatch in metadata", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-other-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("Booking ID mismatch");
    });

    it("rejects payment not in succeeded status", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "waiting_for_capture",
        paid: false,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toContain("not in succeeded");
    });

    it("rejects missing expected order", async () => {
      delete mockRedisStore["booking:order:NM-test-booking"];
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("No expected order found");
    });

    it("rejects payment ID mismatch with expected order", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_wrong",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("Payment ID mismatch");
    });

    it("handles duplicate webhook idempotently in live mode", async () => {
      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res1 = await post(yooEvent(), `Basic ${encoded}`);
      expect(res1.status).toBe(200);

      mockVerifyPayment.mockResolvedValue({
        id: "pi_123",
        status: "succeeded",
        paid: true,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-test-booking", patient_email: "patient@test.com" },
      });
      const res2 = await post(yooEvent(), `Basic ${encoded}`);
      expect(res2.status).toBe(200);
      // Should not re-process
      expect(mockTelegram).toHaveBeenCalledTimes(1);
    });

    it("YooKassa verification failure returns 503", async () => {
      mockVerifyPayment.mockRejectedValue(new Error("YooKassa down"));
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(yooEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.error).toContain("Payment verification failed");
    });
  });

  describe("payment.canceled", () => {
    beforeEach(() => {
      process.env.TEST_MODE = "false";
      process.env.YOOKASSA_SHOP_ID = "shop";
      process.env.YOOKASSA_SECRET_KEY = "secret";
      mockVerifyPayment.mockReset();
      mockVerifyPayment.mockResolvedValue({
        id: "pi_cancel_123",
        status: "canceled",
        paid: false,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: "NM-cancel-test", patient_email: "patient@test.com" },
      });
    });

    it("releases slot on canceled payment", async () => {
      const bookingId = "NM-cancel-test";
      mockRedisStore["booking:details:" + bookingId] = JSON.stringify({
        serviceId: "nevro", date: "2027-07-01", time: "11:00", email: "patient@test.com",
      });
      mockRedisStore["booking:2027-07-01:11:00"] = bookingId;
      mockRedisStore["booking:order:" + bookingId] = JSON.stringify({
        bookingId, paymentId: "pi_cancel_123", serviceId: "nevro",
        amount: 3500, currency: "RUB", email: "patient@test.com", createdAt: new Date().toISOString(),
      });

      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(canceledEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(200);

      // Slot should be freed
      expect(mockRedisStore["booking:2027-07-01:11:00"]).toBeUndefined();
      // Cancelled marker should exist
      expect(mockRedisStore["cancelled:" + bookingId]).toBe("pi_cancel_123");
    });

    it("is idempotent on repeat canceled", async () => {
      const bookingId = "NM-cancel-test";
      mockRedisStore["booking:details:" + bookingId] = JSON.stringify({
        serviceId: "nevro", date: "2027-07-02", time: "14:00", email: "patient@test.com",
      });
      mockRedisStore["booking:2027-07-02:14:00"] = bookingId;
      mockRedisStore["booking:order:" + bookingId] = JSON.stringify({
        bookingId, paymentId: "pi_cancel_123", serviceId: "nevro",
        amount: 3500, currency: "RUB", email: "patient@test.com", createdAt: new Date().toISOString(),
      });

      const encoded = Buffer.from("shop:secret").toString("base64");
      const res1 = await post(canceledEvent(), `Basic ${encoded}`);
      expect(res1.status).toBe(200);
      expect(mockRedisStore["cancelled:" + bookingId]).toBe("pi_cancel_123");
      expect(mockRedisStore["booking:2027-07-02:14:00"]).toBeUndefined();

      const res2 = await post(canceledEvent(), `Basic ${encoded}`);
      expect(res2.status).toBe(200);
      expect(mockRedisStore["booking:2027-07-02:14:00"]).toBeUndefined();
      expect(mockRedisStore["cancelled:" + bookingId]).toBe("pi_cancel_123");
      expect(mockVerifyPayment).toHaveBeenCalledTimes(1);
    });

    it("does NOT release slot if payment was already confirmed (paid)", async () => {
      const bookingId = "NM-cancel-paid-test";
      mockRedisStore["booking:details:" + bookingId] = JSON.stringify({
        serviceId: "nevro", date: "2027-07-03", time: "15:00", email: "patient@test.com",
      });
      mockRedisStore["booking:2027-07-03:15:00"] = bookingId;
      mockRedisStore["booking:order:" + bookingId] = JSON.stringify({
        bookingId, paymentId: "pi_cancel_paid", serviceId: "nevro",
        amount: 3500, currency: "RUB", email: "patient@test.com", createdAt: new Date().toISOString(),
      });
      // Payment already confirmed (partial state)
      mockRedisStore["paid:" + bookingId] = JSON.stringify({ status: "partial", telegram: true, emailPatient: true, emailDoctor: true });

      mockVerifyPayment.mockResolvedValue({
        id: "pi_cancel_paid",
        status: "canceled",
        paid: false,
        amount: { value: "3500.00", currency: "RUB" },
        metadata: { booking_id: bookingId, patient_email: "patient@test.com" },
      });

      const evt = canceledEvent({ id: "pi_cancel_paid", metadata: { booking_id: bookingId, patient_email: "patient@test.com" } });
      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(evt, `Basic ${encoded}`);
      expect(res.status).toBe(200);

      // Slot should still be held
      expect(mockRedisStore["booking:2027-07-03:15:00"]).toBe(bookingId);
      // No cancelled marker
      expect(mockRedisStore["cancelled:" + bookingId]).toBeUndefined();
    });

    it("rejects order mismatch", async () => {
      const bookingId = "NM-cancel-mismatch";
      mockRedisStore["booking:details:" + bookingId] = JSON.stringify({
        serviceId: "nevro", date: "2027-07-04", time: "10:00", email: "patient@test.com",
      });
      mockRedisStore["booking:2027-07-04:10:00"] = bookingId;
      // Different payment ID in expected order
      mockRedisStore["booking:order:" + bookingId] = JSON.stringify({
        bookingId, paymentId: "pi_different", serviceId: "nevro",
        amount: 3500, currency: "RUB", email: "patient@test.com", createdAt: new Date().toISOString(),
      });

      const encoded = Buffer.from("shop:secret").toString("base64");
      const res = await post(canceledEvent(), `Basic ${encoded}`);
      expect(res.status).toBe(503);

      // Slot should NOT be freed
      expect(mockRedisStore["booking:2027-07-04:10:00"]).toBe(bookingId);
      // No cancelled marker
      expect(mockRedisStore["cancelled:" + bookingId]).toBeUndefined();
    });
  });
});
