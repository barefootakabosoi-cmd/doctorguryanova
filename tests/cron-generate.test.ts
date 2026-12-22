import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { mockRedis } = vi.hoisted(() => ({
  mockRedis: {
    get: vi.fn(),
    set: vi.fn(),
    del: vi.fn(),
  },
}));

vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function() { return mockRedis; }) }));

vi.mock("@/lib/content-pipeline", () => ({
  generateArticle: vi.fn(),
}));

vi.mock("@/lib/seo-keywords", () => ({
  getRandomCluster: vi.fn(() => ({ primary: "health", related: [] })),
}));

vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: vi.fn(async () => true),
}));

import { GET } from "../src/app/api/cron/generate/route";
import { generateArticle } from "@/lib/content-pipeline";

describe("cron generate route", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "my-cron-secret");
    vi.stubEnv("KV_REST_API_URL", "https://kv.example.com");
    vi.stubEnv("KV_REST_API_TOKEN", "token");
    vi.mocked(generateArticle).mockResolvedValue({
      status: "success",
      content: {
        post: { title: "Test", readTime: 5, content: "<p>X</p>", slug: "test" },
        titles: {},
        telegramPost: "TG",
      },
    } as any);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 503 (disabled) — CRON_SECRET not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Генерация медицинских статей отключена");
  });

  it("returns 503 (disabled) — always disabled", async () => {
    const res = await GET();
    expect(res.status).toBe(503);
  });

  it("returns 503 when KV not configured", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Генерация медицинских статей отключена");
  });

  it("generateArticle is never called", async () => {
    await GET();
    expect(generateArticle).not.toHaveBeenCalled();
  });

  it("happy path returns 503 (disabled)", async () => {
    const res = await GET();
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Генерация медицинских статей отключена");
    expect(generateArticle).toHaveBeenCalledTimes(0);
  });
});
