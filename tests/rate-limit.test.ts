import { describe, it, expect, vi } from "vitest";
import { checkRateLimit } from "../src/lib/rate-limit";

function fakeRedis() {
  const store: Record<string, number> = {};
  let time = 0;
  return {
    store,
    advanceMs: (ms: number) => { time += ms; },
    incr: vi.fn(async (key: string) => {
      store[key] = (store[key] || 0) + 1;
      return store[key];
    }),
    expire: vi.fn(async () => 1),
    _time: () => time,
  };
}

describe("checkRateLimit", () => {
  it("allows first request within limit", async () => {
    const redis = fakeRedis();
    const result = await checkRateLimit(redis, "test:1", 5, 60_000);
    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(4);
  });

  it("blocks when over limit", async () => {
    const redis = fakeRedis();
    for (let i = 0; i < 5; i++) {
      await checkRateLimit(redis, "test:2", 5, 60_000);
    }
    const result = await checkRateLimit(redis, "test:2", 5, 60_000);
    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfter).toBeGreaterThan(0);
  });

  it("uses separate window keys for different prefixes", async () => {
    const redis = fakeRedis();
    const r1 = await checkRateLimit(redis, "user:a", 1, 60_000);
    expect(r1.allowed).toBe(true);
    const r2 = await checkRateLimit(redis, "user:b", 1, 60_000);
    expect(r2.allowed).toBe(true);
  });

  it("counts down remaining correctly", async () => {
    const redis = fakeRedis();
    const r1 = await checkRateLimit(redis, "test:3", 3, 60_000);
    expect(r1.remaining).toBe(2);
    const r2 = await checkRateLimit(redis, "test:3", 3, 60_000);
    expect(r2.remaining).toBe(1);
    const r3 = await checkRateLimit(redis, "test:3", 3, 60_000);
    expect(r3.remaining).toBe(0);
    const r4 = await checkRateLimit(redis, "test:3", 3, 60_000);
    expect(r4.allowed).toBe(false);
  });
});
