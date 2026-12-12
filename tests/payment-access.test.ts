import { describe, it, expect, vi } from "vitest";
import { checkRateLimit, clientIp, hashIP } from "../src/lib/rate-limit";
import { buildJitsiLink, parseJitsiValue } from "../src/lib/payment-webhook";
import {
  generateBookingId,
  hashToken,
  createBookingAccess,
  verifyAccessToken,
} from "../src/lib/booking-security";

function fakeRedis() {
  const store: Record<string, unknown> = {};
  return {
    store,
    get: vi.fn(async (key: string) => store[key] ?? null),
    set: vi.fn(async (key: string, value: unknown, opts?: any) => { store[key] = value; }),
    del: vi.fn(async (key: string) => { delete store[key]; }),
    incr: vi.fn(async (key: string) => {
      const cur = (store[key] as number) || 0;
      store[key] = cur + 1;
      return cur + 1;
    }),
    expire: vi.fn(async () => 1),
  };
}

describe("accessToken flow (fake Redis)", () => {
  it("creates and verifies access token", async () => {
    const redis = fakeRedis();
    const bookingId = generateBookingId();
    const token = await createBookingAccess(redis as any, bookingId);

    expect(await redis.get(`token:${bookingId}`)).toBe(hashToken(token));

    const ok = await verifyAccessToken(redis as any, bookingId, token);
    expect(ok).toBe(true);
  });

  it("rejects wrong token", async () => {
    const redis = fakeRedis();
    const bookingId = generateBookingId();
    await createBookingAccess(redis as any, bookingId);

    const ok = await verifyAccessToken(redis as any, bookingId, "wrong");
    expect(ok).toBe(false);
  });

  it("rejects token for unknown bookingId", async () => {
    const redis = fakeRedis();
    const ok = await verifyAccessToken(redis as any, "NM-unknown", "any");
    expect(ok).toBe(false);
  });

  it("status endpoint via verifyAccessToken returns false without token", async () => {
    const redis = fakeRedis();
    const bookingId = generateBookingId();
    await createBookingAccess(redis as any, bookingId);

    const ok = await verifyAccessToken(redis as any, bookingId, "");
    expect(ok).toBe(false);
  });
});

describe("rate-limit for booking/payment", () => {
  it("allows up to 5 requests per minute", async () => {
    const redis = fakeRedis();
    for (let i = 0; i < 5; i++) {
      const r = await checkRateLimit(redis as any, "booking:testip", 5, 60_000);
      expect(r.allowed).toBe(true);
    }
    const r6 = await checkRateLimit(redis as any, "booking:testip", 5, 60_000);
    expect(r6.allowed).toBe(false);
  });

  it("separate keys for different IPs", async () => {
    const redis = fakeRedis();
    const r1 = await checkRateLimit(redis as any, "booking:ip1", 1, 60_000);
    expect(r1.allowed).toBe(true);
    const r2 = await checkRateLimit(redis as any, "booking:ip2", 1, 60_000);
    expect(r2.allowed).toBe(true);
    const r3 = await checkRateLimit(redis as any, "booking:ip1", 1, 60_000);
    expect(r3.allowed).toBe(false);
  });

  it("returns retryAfter on block", async () => {
    const redis = fakeRedis();
    await checkRateLimit(redis as any, "payment:testip", 1, 60_000);
    const r = await checkRateLimit(redis as any, "payment:testip", 1, 60_000);
    expect(r.allowed).toBe(false);
    expect(r.retryAfter).toBeGreaterThan(0);
  });
});

describe("bookingId format", () => {
  it("starts with NM- and contains UUID", () => {
    const id = generateBookingId();
    expect(id).toMatch(/^NM-/);
    const uuidPart = id.slice(3);
    expect(uuidPart.split("-").length).toBe(5);
  });
});

describe("parseJitsiValue", () => {
  it("extracts room name from full URL", () => {
        expect(parseJitsiValue("https://meet.jit.si/guryanova-abc123#config")).toBe("guryanova-abc123");
  });

  it("passes through plain room name", () => {
        expect(parseJitsiValue("guryanova-abc123")).toBe("guryanova-abc123");
  });

  it("returns empty for null", () => {
        expect(parseJitsiValue(null)).toBe("");
  });
});

describe("buildJitsiLink", () => {
  it("produces URL with room name", () => {
        const url = buildJitsiLink("guryanova-test");
    expect(url).toContain("guryanova-test");
    expect(url).toContain("prejoinPageEnabled=false");
  });
});

describe("clientIp / hashIP", () => {
  it("extracts IP from x-forwarded-for", () => {
    const req = { headers: { get: (name: string) => name === "x-forwarded-for" ? "1.2.3.4, 5.6.7.8" : null } } as any;
    expect(clientIp(req)).toBe("1.2.3.4");
  });

  it("falls back to x-real-ip", () => {
    const req = { headers: { get: (name: string) => name === "x-real-ip" ? "9.9.9.9" : null } } as any;
    expect(clientIp(req)).toBe("9.9.9.9");
  });

  it("falls back to unknown", () => {
    const req = { headers: { get: () => null } } as any;
    expect(clientIp(req)).toBe("unknown");
  });

  it("hashIP returns hex string", () => {
    const hash = hashIP("1.2.3.4");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });
});
