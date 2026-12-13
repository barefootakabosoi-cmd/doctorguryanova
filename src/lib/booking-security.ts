import crypto from "crypto";

export function generateBookingId(): string {
  return "NM-" + crypto.randomUUID();
}

export function generateAccessToken(): string {
  return crypto.randomUUID();
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export async function createBookingAccess(
  redis: { set(key: string, value: unknown, opts?: { ex?: number }): Promise<unknown> },
  bookingId: string
): Promise<string> {
  const token = generateAccessToken();
  const hash = hashToken(token);
  await redis.set(`token:${bookingId}`, hash, { ex: 86400 * 90 });
  return token;
}

export async function verifyAccessToken(
  redis: { get(key: string): Promise<unknown> },
  bookingId: string,
  token: string
): Promise<boolean> {
  const stored = await redis.get(`token:${bookingId}`);
  if (!stored || typeof stored !== "string") return false;
  const inputHash = hashToken(token);
  if (inputHash.length !== stored.length) return false;
  return crypto.timingSafeEqual(Buffer.from(inputHash), Buffer.from(stored));
}

export function checkTestMode(): void {
  if (process.env.TEST_MODE === "true" && process.env.VERCEL_ENV === "production") {
    const err = new Error("TEST_MODE запрещён в production");
    (err as any).status = 503;
    throw err;
  }
}

export function computeSlotTTL(date: string, time: string, durationMinutes = 60): number {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const appointmentEnd = Date.UTC(y, m - 1, d, hh - 3, mm) + durationMinutes * 60_000;
  const ttlEnd = appointmentEnd + 86400_000;
  const now = Date.now();
  return Math.max(300, Math.ceil((ttlEnd - now) / 1000));
}
