import { describe, it, expect, vi, beforeEach } from "vitest";
import type { GeoPageAudit } from "../src/lib/marketing/types";

// ---------------------------------------------------------------------------
// Mock Redis
// ---------------------------------------------------------------------------
const mockStore: Record<string, unknown> = {};
const { mockRedis } = vi.hoisted(() => ({
  mockRedis: {
    get: vi.fn(async (k: string) => mockStore[k] ?? null),
    set: vi.fn(async (k: string, v: unknown, opts?: any) => {
      mockStore[k] = v;
    }),
    del: vi.fn(async (k: string) => {
      delete mockStore[k];
    }),
    incr: vi.fn(async () => 1),
    expire: vi.fn(async () => 1),
    smembers: vi.fn(async (k: string) => {
      const val = mockStore[k];
      return Array.isArray(val) ? val : [];
    }),
    sadd: vi.fn(async (k: string, ...members: string[]) => {
      if (!Array.isArray(mockStore[k])) mockStore[k] = [];
      for (const m of members) {
        if (!(mockStore[k] as string[]).includes(m)) {
          (mockStore[k] as string[]).push(m);
        }
      }
      return 1;
    }),
    srem: vi.fn(async (k: string, ...members: string[]) => {
      if (Array.isArray(mockStore[k])) {
        mockStore[k] = (mockStore[k] as string[]).filter((m) => !members.includes(m));
      }
      return members.length;
    }),
    mget: vi.fn(async (...keys: string[]) => {
      return keys.map((k) => mockStore[k] ?? null);
    }),
  },
}));

vi.mock("@upstash/redis", () => ({
  Redis: vi.fn(function () {
    return mockRedis;
  }),
}));

vi.mock("@/lib/preview-guard", () => ({
  previewGuard: vi.fn(() => null),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 19 })),
}));

// Mock audit: возвращаем пустой успешный результат (не делаем реальных fetch)
const mockAuditResult: GeoPageAudit = {
  url: "/",
  status: "ok",
  hasClearAnswer: true,
  hasAuthor: true,
  hasDates: true,
  hasSources: true,
  hasStructuredData: true,
  issues: [],
};

vi.mock("@/lib/geo/geo-audit", () => ({
  auditAllTargetPages: vi.fn(async () =>
    ["/", "/nevrologiya", "/refleksoterapiya", "/integrativnaya-meditsina", "/nutritsiologiya", "/kompleksnaya-konsultatsiya", "/blog"].map(
      (url) => ({ ...mockAuditResult, url }),
    ),
  ),
  auditTargetPages: ["/", "/nevrologiya", "/refleksoterapiya", "/integrativnaya-meditsina", "/nutritsiologiya", "/kompleksnaya-konsultatsiya", "/blog"],
  clearAuditCache: vi.fn(),
}));

import { GET } from "../src/app/api/marketing/geo/route";
import { POST } from "../src/app/api/marketing/geo/checks/route";
import { resetRedisSingleton } from "../src/lib/geo/geo-data";

function makeGet() {
  return new Request("http://localhost/api/marketing/geo");
}

function makePost(body: unknown): Request {
  return new Request("http://localhost/api/marketing/geo/checks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("GET /api/marketing/geo", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.KV_REST_API_URL = "https://kv.example.com";
    process.env.KV_REST_API_TOKEN = "token";
    resetRedisSingleton();
  });

  it("returns GeoData with empty checks and audit results", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toHaveProperty("generatedAt");
    expect(body).toHaveProperty("summary");
    expect(body.summary.checks).toBe(0);
    expect(body.checks).toEqual([]);
    expect(body.controlQueries).toBeDefined();
    expect(body.controlQueries.length).toBeGreaterThan(0);
    expect(body.recommendations).toBeDefined();
    // Аудит выполняется всегда
    expect(body.audits).toHaveLength(7);
    expect(body.audits[0]).toHaveProperty("url");
    expect(body.audits[0].status).toBe("ok");
    // GET не пишет в Redis
    expect(mockRedis.set).not.toHaveBeenCalled();
  });

  it("returns degraded response with audits when Redis not configured", async () => {
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    resetRedisSingleton();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    // Источник ручных проверок — not-configured
    expect(body.sources[0].status).toBe("not-configured");
    // Аудит всё равно выполнен
    expect(body.audits).toHaveLength(7);
    expect(body.summary.checks).toBe(0);
  });

  it("returns audit source state", async () => {
    const res = await GET();
    const body = await res.json();
    const auditSource = body.sources.find((s: any) => s.id === "geo-audit");
    expect(auditSource).toBeDefined();
    expect(auditSource.status).toBe("ok");
    expect(auditSource.label).toBe("Аудит страниц");
  });
});

describe("POST /api/marketing/geo/checks", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.KV_REST_API_URL = "https://kv.example.com";
    process.env.KV_REST_API_TOKEN = "token";
    resetRedisSingleton();
  });

  it("creates a check and returns 201", async () => {
    const res = await POST(
      makePost({
        provider: "gemini",
        query: "остеохондроз шейного отдела",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: true,
        siteLinked: false,
        sourceUrls: ["https://example.com/page1"],
        competingSources: ["Клиника X"],
        accuracy: "correct",
        notes: "Тест",
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toHaveProperty("check");
    expect(body).toHaveProperty("summary");
    expect(body.check.query).toBe("остеохондроз шейного отдела");
    expect(body.check.provider).toBe("gemini");
    expect(body.check.id).toBeDefined();
    expect(body.summary.checks).toBe(1);
    expect(body.summary.queries).toBe(1);
    expect(body.summary.siteMentionRate).toBe(1);
    expect(body.summary.siteLinkRate).toBe(0);
  });

  it("returns 503 when Redis not configured", async () => {
    delete process.env.KV_REST_API_URL;
    delete process.env.KV_REST_API_TOKEN;
    resetRedisSingleton();
    const res = await POST(
      makePost({
        provider: "chatgpt",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: false,
        doctorMentioned: false,
        siteLinked: false,
        sourceUrls: [],
        competingSources: [],
        accuracy: "not-mentioned",
      }),
    );
    expect(res.status).toBe(503);
  });

  it("returns 400 on invalid input", async () => {
    const res = await POST(makePost({ provider: "invalid" }));
    expect(res.status).toBe(400);
  });

  it("returns 400 on missing required fields", async () => {
    const res = await POST(makePost({}));
    expect(res.status).toBe(400);
  });

  it("normalizes siteLinked=false when siteMentioned=false", async () => {
    const res = await POST(
      makePost({
        provider: "chatgpt",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: false,
        doctorMentioned: false,
        siteLinked: true, // противоречие
        sourceUrls: [],
        competingSources: [],
        accuracy: "not-mentioned",
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.check.siteMentioned).toBe(false);
    expect(body.check.siteLinked).toBe(false); // нормализовано
  });

  it("preserves siteLinked=true when siteMentioned=true", async () => {
    const res = await POST(
      makePost({
        provider: "chatgpt",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: false,
        siteLinked: true,
        sourceUrls: [],
        competingSources: [],
        accuracy: "correct",
      }),
    );
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.check.siteLinked).toBe(true);
  });

  it("returns 400 on email in notes (PII)", async () => {
    const res = await POST(
      makePost({
        provider: "chatgpt",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: false,
        siteLinked: false,
        sourceUrls: [],
        competingSources: [],
        accuracy: "correct",
        notes: "email: patient@mail.ru",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("returns 400 on phone in notes (PII)", async () => {
    const res = await POST(
      makePost({
        provider: "chatgpt",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: false,
        siteLinked: false,
        sourceUrls: [],
        competingSources: [],
        accuracy: "correct",
        notes: "phone +7 999 888 77 66",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("calculates correct summary with own-domain sourcePages only", async () => {
    // Проверка со ссылками на свой домен и чужой
    await POST(
      makePost({
        provider: "chatgpt",
        query: "мигрень",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: false,
        siteLinked: true,
        sourceUrls: [
          "https://doctorguryanova.ru/nevrologiya",
          "https://example.com/other", // не считается
        ],
        competingSources: [],
        accuracy: "correct",
      }),
    );

    await POST(
      makePost({
        provider: "perplexity",
        query: "мигрень",
        checkedAt: "2026-12-13T11:00:00.000Z",
        siteMentioned: false,
        doctorMentioned: false,
        siteLinked: false,
        sourceUrls: [],
        competingSources: ["Конкурент"],
        accuracy: "not-mentioned",
      }),
    );

    await POST(
      makePost({
        provider: "gemini",
        query: "головокружение",
        checkedAt: "2026-12-13T12:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: true,
        siteLinked: true,
        sourceUrls: [
          "https://www.doctorguryanova.ru/golovokruzhenie",
          "https://other.ru/page",
        ],
        competingSources: [],
        accuracy: "partial",
      }),
    );

    const res = await GET();
    const body = await res.json();
    expect(body.summary.checks).toBe(3);
    expect(body.summary.queries).toBe(2);
    expect(body.summary.siteMentionRate).toBeCloseTo(2 / 3, 4);
    expect(body.summary.siteLinkRate).toBeCloseTo(2 / 3, 4);
    // sourcePages = только уникальные doctorguryanova.ru URLs
    expect(body.summary.sourcePages).toBe(2);
    expect(body.summary.lastCheckedAt).toBe("2026-12-13T12:00:00.000Z");
  });

  it("does not store PII fields in check data", async () => {
    const res = await POST(
      makePost({
        provider: "alice",
        query: "test",
        checkedAt: "2026-12-13T10:00:00.000Z",
        siteMentioned: true,
        doctorMentioned: false,
        siteLinked: false,
        sourceUrls: [],
        competingSources: [],
        accuracy: "correct",
      }),
    );
    const body = await res.json();
    const piiFields = ["name", "email", "phone", "passport", "snils", "inn", "address", "birthDate", "ip"];
    for (const field of piiFields) {
      expect(body.check).not.toHaveProperty(field);
    }
    // Проверяем что сохранённый JSON тоже без PII
    const savedKeys = Object.keys(mockStore).filter((k) => k.startsWith("marketing:geo:checks:"));
    for (const key of savedKeys) {
      const raw = mockStore[key];
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      for (const field of piiFields) {
        expect(parsed).not.toHaveProperty(field);
      }
    }
  });
});
