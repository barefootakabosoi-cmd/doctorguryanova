export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfter?: number;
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
