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

function makeReq(secret?: string) {
  const headers: Record<string, string> = {};
  if (secret !== undefined) headers["authorization"] = `Bearer ${secret}`;
  return {
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  } as any;
}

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

  it("returns 503 when CRON_SECRET not set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await GET(makeReq());
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Cron not configured");
  });

  it("returns 401 with wrong secret", async () => {
    const res = await GET(makeReq("wrong-secret"));
    expect(res.status).toBe(401);
  });

  it("returns 503 when KV not configured", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    const res = await GET(makeReq("my-cron-secret"));
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("KV not configured");
  });

  it("KV guard runs before generateArticle", async () => {
    vi.stubEnv("KV_REST_API_URL", "");
    await GET(makeReq("my-cron-secret"));
    expect(generateArticle).not.toHaveBeenCalled();
  });

  it("happy path returns success with draftId", async () => {
    const res = await GET(makeReq("my-cron-secret"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.draftId).toMatch(/^draft-/);
    expect(generateArticle).toHaveBeenCalledTimes(1);
  });
});
