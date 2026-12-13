import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

// Мокаем Redis до всех импортов
vi.mock("@upstash/redis", () => {
  const mockRedis = {
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
    scan: vi.fn(),
    pipeline: vi.fn(() => ({
      get: vi.fn(),
      exec: vi.fn(),
    })),
  };
  return { Redis: function () { return mockRedis; } };
});

// Мокаем process.env
const originalEnv = process.env;
beforeEach(() => {
  vi.resetAllMocks();
  process.env = { ...originalEnv, KV_REST_API_URL: "https://test.upstash.io", KV_REST_API_TOKEN: "test-token" };
});

import { Redis } from "@upstash/redis";
import { GET as slotsGET } from "@/app/api/booking/slots/route";
import { GET as adminGET, PUT as adminPUT } from "@/app/api/admin/schedule/route";
import { defaultScheduleSettings } from "@/lib/schedule";

function mockRequest(url: string, init?: RequestInit): NextRequest {
  return new Request(`http://localhost${url}`, init) as unknown as NextRequest;
}

// Дата, которая гарантированно в будущем
const FUTURE_DATE = "2099-06-14";
const FUTURE_SETTINGS = {
  durationMinutes: 60,
  days: Object.fromEntries(
    [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
  ),
  overrides: [
    { date: FUTURE_DATE, type: "extra" as const, intervals: [{ start: "09:00", end: "10:00" }] },
  ],
};

// ─── /api/booking/slots ─────────────────────────────────────────────

describe("GET /api/booking/slots", () => {
  it("возвращает 400 без date", async () => {
    const req = mockRequest("/api/booking/slots");
    const res = await slotsGET(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBeDefined();
  });

  it("возвращает 503 без KV", async () => {
    process.env.KV_REST_API_URL = "";
    const req = mockRequest(`/api/booking/slots?date=${FUTURE_DATE}`);
    const res = await slotsGET(req);
    expect(res.status).toBe(503);
  });

  it("возвращает пустой массив для закрытого дня (все дни закрыты в default)", async () => {
    const redis = new (Redis as any)();
    vi.mocked(redis.get).mockResolvedValue(null);
    vi.mocked(redis.pipeline).mockReturnValue({
      get: vi.fn(),
      exec: vi.fn().mockResolvedValue([]),
    } as any);

    // Default settings: все дни enabled но intervals пустые → 0 слотов
    const req = mockRequest("/api/booking/slots?date=2099-06-15");
    const res = await slotsGET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.slots).toEqual([]);
  });

  it("возвращает 503 при ошибке pipeline", async () => {
    const redis = new (Redis as any)();
    vi.mocked(redis.get).mockResolvedValue(FUTURE_SETTINGS);
    vi.mocked(redis.pipeline).mockReturnValue({
      get: vi.fn(),
      exec: vi.fn().mockRejectedValue(new Error("pipeline error")),
    } as any);

    const req = mockRequest(`/api/booking/slots?date=${FUTURE_DATE}`);
    const res = await slotsGET(req);
    expect(res.status).toBe(503);
  });

  it("возвращает 503 при ошибке чтения настроек, не подменяя их пустым расписанием", async () => {
    const redis = new (Redis as any)();
    vi.mocked(redis.get).mockRejectedValue(new Error("Redis unavailable"));

    const res = await slotsGET(mockRequest(`/api/booking/slots?date=${FUTURE_DATE}`));

    expect(res.status).toBe(503);
  });
});

// ─── /api/admin/schedule ────────────────────────────────────────────

describe("GET /api/admin/schedule", () => {
  it("возвращает настройки и занятые слоты", async () => {
    const redis = new (Redis as any)();
    const defaults = defaultScheduleSettings();
    vi.mocked(redis.get).mockResolvedValue(JSON.parse(JSON.stringify(defaults)));
    vi.mocked(redis.pipeline).mockReturnValue({
      get: vi.fn(),
      exec: vi.fn().mockResolvedValue([]),
    } as any);

    const res = await adminGET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.settings).toBeDefined();
    expect(Array.isArray(body.occupied)).toBe(true);
  });
});

describe("PUT /api/admin/schedule — конфликт с paid booking", () => {
  it("возвращает 409 при конфликте с оплаченной записью", async () => {
    const redis = new (Redis as any)();

    // Настройки: все дни закрыты
    const newSettings = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [],
    };

    // SCAN находит paid:BOOKING123
    vi.mocked(redis.scan).mockResolvedValue(["0", ["paid:BOOKING123"]]);

    // booking:details:BOOKING123 — дата, которая не будет доступна в новом расписании
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === "paid:BOOKING123") return "1";
      return { serviceId: "nevrologiya", date: FUTURE_DATE, time: "10:00" };
    });

    const req = mockRequest("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSettings),
    });

    const res = await adminPUT(req);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.conflicts).toBeDefined();
    expect(body.conflicts.length).toBe(1);
    expect(body.conflicts[0].bookingId).toBe("BOOKING123");
  });

  it("успешно сохраняет без конфликтов", async () => {
    const redis = new (Redis as any)();

    const newSettings = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [
          String(d),
          {
            enabled: d === 0,
            intervals: d === 0 ? [{ start: "09:00", end: "10:00" }] : [],
            breaks: [],
          },
        ])
      ),
      overrides: [],
    };

    vi.mocked(redis.scan).mockResolvedValue(["0", []]); // Нет paid записей
    vi.mocked(redis.set).mockResolvedValue("OK");

    const req = mockRequest("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSettings),
    });

    const res = await adminPUT(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
  });

  it("не считает прошлую оплаченную запись конфликтом", async () => {
    const redis = new (Redis as any)();
    const newSettings = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [],
    };
    vi.mocked(redis.scan).mockResolvedValue(["0", ["paid:PAST_BOOKING"]]);
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === "paid:PAST_BOOKING") return "1";
      return { serviceId: "nevro", date: "2000-01-01", time: "10:00" };
    });

    const res = await adminPUT(mockRequest("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSettings),
    }));

    expect(res.status).toBe(200);
    expect(redis.set).toHaveBeenCalled();
  });

  it("не сохраняет расписание, если оплаченную запись не удалось проверить", async () => {
    const redis = new (Redis as any)();
    const newSettings = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [],
    };
    vi.mocked(redis.scan).mockResolvedValue(["0", ["paid:BOOKING123"]]);
    vi.mocked(redis.get).mockImplementation(async (key: string) => {
      if (key === "paid:BOOKING123") return "1";
      throw new Error("Redis unavailable");
    });

    const res = await adminPUT(mockRequest("/api/admin/schedule", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(newSettings),
    }));

    expect(res.status).toBe(500);
    expect(redis.set).not.toHaveBeenCalled();
  });
});
