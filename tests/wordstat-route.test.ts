import { describe, it, expect, vi, beforeEach } from "vitest";

const mockStore: Record<string, unknown> = {};
const { mockRedis, mockWithYandexDirect, mockGetSearchProviderCredentialAccess } = vi.hoisted(() => ({
  mockRedis: {
    get: vi.fn(async (k: string) => mockStore[k] ?? null),
    set: vi.fn(async (k: string, v: unknown, opts?: any) => { mockStore[k] = v; }),
    del: vi.fn(async (k: string) => { delete mockStore[k]; }),
    incr: vi.fn(async (k: string) => {
      const n = (mockStore[k] as number || 0) + 1;
      mockStore[k] = n;
      return n;
    }),
    expire: vi.fn(async () => 1),
  },
  mockWithYandexDirect: vi.fn(async (callback: (token: string) => Promise<unknown>) => callback("direct-token")),
  mockGetSearchProviderCredentialAccess: vi.fn(async () => ({
    tenantId: "tenant-test",
    withYandexDirect: mockWithYandexDirect,
  })),
}));

vi.mock("@upstash/redis", () => ({ Redis: vi.fn(function() { return mockRedis; }) }));

vi.mock("@/lib/wordstat", () => ({
  fetchWordstat: vi.fn(),
  cacheKey: vi.fn((k: string[], r: number[]) => `ws:mock-${k.join(",")}`),
  prepareKeywords: vi.fn((k: string[]) => k.map((x) => x.trim()).filter(Boolean)),
  validateRegionIds: vi.fn(() => null),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, remaining: 19 })),
}));

vi.mock("@/lib/business-director/tenant-search-credentials", () => ({
  getSearchProviderCredentialAccess: mockGetSearchProviderCredentialAccess,
}));

import { POST } from "../src/app/api/marketing/wordstat/route";
import { checkRateLimit } from "@/lib/rate-limit";
import { fetchWordstat, prepareKeywords } from "@/lib/wordstat";

function makePost(body: unknown) {
  return {
    json: async () => body,
  } as any;
}

describe("wordstat route", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach((k) => delete mockStore[k]);
    process.env.KV_REST_API_URL = "https://kv.example.com";
    process.env.KV_REST_API_TOKEN = "token";
    mockWithYandexDirect.mockImplementation(async callback => callback("direct-token"));
    mockGetSearchProviderCredentialAccess.mockResolvedValue({
      tenantId: "tenant-test",
      withYandexDirect: mockWithYandexDirect,
    });
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true, remaining: 19 });
    vi.mocked(fetchWordstat).mockReset();
  });

  it("returns 503 when the tenant has no connected Direct integration", async () => {
    mockWithYandexDirect.mockResolvedValueOnce(null);
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "YANDEX_DIRECT_NOT_CONNECTED" });
  });

  it("returns 503 when KV not configured", async () => {
    delete process.env.KV_REST_API_URL;
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(503);
  });

  it("returns 400 on invalid input", async () => {
    const res = await POST(makePost({ keywords: "not-array" }));
    expect(res.status).toBe(400);
  });

  it("returns cached results on hit (before rate limit)", async () => {
    const cKey = "ws:mock-test";
    mockStore[cKey] = JSON.stringify([{ Keyword: "test", RegionIds: [0], AllDevices: "YES", MobilePhones: "NO", Tablets: "NO", Desktops: "YES" }]);
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cached).toBe(true);
    expect(body.kind).toBe("presence_forecast");
    expect(body.results).toHaveLength(1);
    expect(body.results[0].AllDevices).toBe("YES");
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it("ignores corrupt cache and calls API", async () => {
    const cKey = "ws:mock-test";
    mockStore[cKey] = "not-json";
    vi.mocked(fetchWordstat).mockResolvedValueOnce([{ Keyword: "test", RegionIds: [0], AllDevices: "NO", MobilePhones: "NO", Tablets: "NO", Desktops: "NO" }]);
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cached).toBe(false);
    expect(fetchWordstat).toHaveBeenCalledWith("direct-token", ["test"], [0]);
  });

  it("returns 429 on rate limit", async () => {
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfter: 3 });
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(429);
  });

  it("returns 502 on Yandex API error without exposing provider response details", async () => {
    vi.mocked(fetchWordstat).mockRejectedValueOnce(new Error("Yandex API HTTP 403"));
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "YANDEX_WORDSTAT_REQUEST_FAILED" });
  });

  it("happy path returns results with cached=false", async () => {
    vi.mocked(fetchWordstat).mockResolvedValueOnce([{ Keyword: "test", RegionIds: [0], AllDevices: "YES", MobilePhones: "NO", Tablets: "NO", Desktops: "NO" }]);
    const res = await POST(makePost({ keywords: ["test"], regionIds: [0] }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.cached).toBe(false);
    expect(body.kind).toBe("presence_forecast");
    expect(body.results).toHaveLength(1);
    expect(body.results[0].AllDevices).toBe("YES");
    expect(fetchWordstat).toHaveBeenCalledTimes(1);
  });

  it("prepareKeywords used before cache/API", async () => {
    vi.mocked(prepareKeywords).mockReturnValueOnce(["cleaned"]);
    const res = await POST(makePost({ keywords: ["  test  "], regionIds: [0] }));
    expect(res.status).toBe(200);
  });

  it("rejects all-empty keywords", async () => {
    vi.mocked(prepareKeywords).mockReturnValueOnce([]);
    const res = await POST(makePost({ keywords: ["  "], regionIds: [0] }));
    expect(res.status).toBe(400);
  });
});
