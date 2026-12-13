import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  generateBookingId,
  generateAccessToken,
  hashToken,
  createBookingAccess,
  verifyAccessToken,
  checkTestMode,
  computeSlotTTL,
} from "../src/lib/booking-security";

describe("generateBookingId", () => {
  it("starts with NM-", () => {
    expect(generateBookingId()).toMatch(/^NM-/);
  });

  it("produces unique IDs", () => {
    const a = generateBookingId();
    const b = generateBookingId();
    expect(a).not.toBe(b);
  });

  it("is longer than NM- alone", () => {
    expect(generateBookingId().length).toBeGreaterThan(3);
  });
});

describe("hashToken", () => {
  it("returns a 64-char hex string", () => {
    const hash = hashToken("test-token");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is deterministic", () => {
    expect(hashToken("abc")).toBe(hashToken("abc"));
  });

  it("differs for different inputs", () => {
    expect(hashToken("abc")).not.toBe(hashToken("xyz"));
  });
});

describe("createBookingAccess / verifyAccessToken", () => {
  it("stores hash and verifies token", async () => {
    const store: Record<string, unknown> = {};
    const fakeRedis = {
      set: async (key: string, value: unknown, opts?: any) => { store[key] = value; },
      get: async (key: string) => store[key] ?? null,
    };

    const bookingId = "NM-test-1";
    const token = await createBookingAccess(fakeRedis as any, bookingId);
    expect(typeof token).toBe("string");
    expect(token.length).toBeGreaterThan(0);

    const valid = await verifyAccessToken(fakeRedis as any, bookingId, token);
    expect(valid).toBe(true);

    const wrong = await verifyAccessToken(fakeRedis as any, bookingId, "wrong-token");
    expect(wrong).toBe(false);
  });

  it("rejects unknown bookingId", async () => {
    const store: Record<string, unknown> = {};
    const fakeRedis = {
      get: async (key: string) => store[key] ?? null,
    };
    const valid = await verifyAccessToken(fakeRedis as any, "NM-nonexistent", "any-token");
    expect(valid).toBe(false);
  });
});

describe("computeSlotTTL", () => {
  it("returns at least 300 seconds", () => {
    const ttl = computeSlotTTL("2026-12-12", "10:00");
    expect(ttl).toBeGreaterThanOrEqual(300);
  });

  it("grows for farther dates", () => {
    const near = computeSlotTTL("2026-12-13", "10:00");
    const far = computeSlotTTL("2027-06-01", "10:00");
    expect(far).toBeGreaterThan(near);
  });

  it("uses Europe/Moscow for appointment end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-12T06:30:00.000Z"));
    try {
      expect(computeSlotTTL("2027-01-12", "10:00", 60)).toBe(91_800);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("checkTestMode", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("does not throw when TEST_MODE is not set", () => {
    delete process.env.TEST_MODE;
    expect(() => checkTestMode()).not.toThrow();
  });

  it("does not throw in non-production", () => {
    process.env.TEST_MODE = "true";
    delete process.env.VERCEL_ENV;
    expect(() => checkTestMode()).not.toThrow();
  });

  it("throws 503 when TEST_MODE=true in production", () => {
    process.env.TEST_MODE = "true";
    process.env.VERCEL_ENV = "production";
    expect(() => checkTestMode()).toThrow();
    try {
      checkTestMode();
    } catch (e: any) {
      expect(e.status).toBe(503);
    }
  });
});
