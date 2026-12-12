import type { NextRequest } from "next/server";
import crypto from "crypto";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter?: number;
}

export function clientIp(req: NextRequest): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || req.headers.get("x-real-ip")
    || "unknown";
}

export function hashIP(ip: string): string {
  return crypto.createHash("sha256").update(ip).digest("hex");
}

export async function checkRateLimit(
  redis: {
    incr(key: string): Promise<number>;
    expire(key: string, seconds: number): Promise<number>;
  },
  key: string,
  limit: number,
  windowMs: number
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowKey = `rl:${key}:${Math.floor(now / windowMs)}`;
  const count = await redis.incr(windowKey);
  if (count === 1) {
    await redis.expire(windowKey, Math.ceil(windowMs / 1000));
  }
  if (count > limit) {
    const retryAfter = windowMs - (now % windowMs);
    return { allowed: false, remaining: 0, retryAfter: Math.ceil(retryAfter / 1000) };
  }
  return { allowed: true, remaining: Math.max(0, limit - count) };
}
