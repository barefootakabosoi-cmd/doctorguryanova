import crypto from "crypto";

export interface PaymentState {
  status: "partial" | "completed" | "refunded";
  telegram: boolean | null;
  emailPatient: boolean | null;
  emailDoctor: boolean | null;
  jitsiRoom?: string;
  paidAt?: string;
  /** Present only when status === "refunded" */
  refundedAt?: string;
  refundPaymentId?: string;
}

export interface ExpectedOrder {
  bookingId: string;
  paymentId: string;
  serviceId: string;
  amount: number;
  currency: string;
  email: string;
  createdAt: string;
}

export function buildJitsiLink(room: string): string {
  return `https://meet.jit.si/${room}#config.prejoinPageEnabled=false&config.startWithAudioMuted=true`;
}

export function parseJitsiValue(raw: unknown): string {
  if (!raw || typeof raw !== "string") return "";
  if (raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      return url.pathname.replace(/^\//, "").split("#")[0];
    } catch {
      return "";
    }
  }
  return raw;
}

export async function getOrCreateJitsiRoom(
  redis: { get(key: string): Promise<any>; set(key: string, value: any, opts?: any): Promise<any> },
  bookingId: string
): Promise<string> {
  const key = `jitsi:${bookingId}`;
  const saved = await redis.get(key);
  if (saved && typeof saved === "string") {
    return parseJitsiValue(saved);
  }
  const room = `guryanova-${crypto.randomUUID()}`;
  await redis.set(key, room, { ex: 86400 * 90 });
  return room;
}

export function parsePaymentState(raw: unknown): PaymentState | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && parsed.status) {
      return parsed as PaymentState;
    }
    return null;
  } catch {
    return null;
  }
}

export function isPaidPaymentValue(raw: unknown): boolean {
  if (raw === "1") return true;
  const state = parsePaymentState(raw);
  return state?.status === "partial" || state?.status === "completed" || state?.status === "refunded";
}

export async function acquireProcessingLock(
  redis: { set(key: string, value: any, opts?: any): Promise<any> },
  bookingId: string
): Promise<boolean> {
  const result = await redis.set(`processing:${bookingId}`, "1", { nx: true, ex: 300 });
  return result !== null;
}

export async function releaseProcessingLock(
  redis: { del(key: string): Promise<any> },
  bookingId: string
): Promise<void> {
  await redis.del(`processing:${bookingId}`);
}

export async function savePaymentState(
  redis: { set(key: string, value: any, opts?: any): Promise<any> },
  bookingId: string,
  state: PaymentState
): Promise<void> {
  await redis.set(`paid:${bookingId}`, JSON.stringify(state), { ex: 86400 * 90 });
}

export async function saveExpectedOrder(
  redis: { set(key: string, value: any, opts?: any): Promise<any> },
  bookingId: string,
  order: ExpectedOrder
): Promise<void> {
  await redis.set(`booking:order:${bookingId}`, JSON.stringify(order), { ex: 86400 * 90 });
}

export interface BookingDetails {
  serviceId: string;
  date: string;
  time: string;
  email?: string;
  attribution?: unknown;
}

/**
 * Store a cancelled payment marker so we can reject reuse and show status.
 * Uses paymentId as value for audit; TTL matches the order TTL.
 */
export async function saveCancelledState(
  redis: { set(key: string, value: any, opts?: any): Promise<any> },
  bookingId: string,
  paymentId: string
): Promise<void> {
  await redis.set("cancelled:" + bookingId, paymentId, { ex: 86400 * 90 });
}

/**
 * Check if a booking has a cancelled marker.
 */
export async function isPaymentCancelled(
  redis: { get(key: string): Promise<any> },
  bookingId: string
): Promise<boolean> {
  const val = await redis.get("cancelled:" + bookingId);
  return val !== null && val !== undefined;
}

/**
 * Release a booking slot ("booking:date:time") only if the current value
 * matches the given bookingId. Uses a Lua script for atomic compare-and-delete,
 * falling back to get-then-del for mocked Redis in tests.
 * Returns true when the slot was actually freed.
 */
export async function releaseBookingSlot(
  redis: { eval?: (script: string, keys: string[], args: string[]) => Promise<any>; get(key: string): Promise<any>; del(key: string): Promise<any> },
  date: string,
  time: string,
  bookingId: string
): Promise<boolean> {
  const slotKey = "booking:" + date + ":" + time;
  if (typeof redis.eval === "function") {
    const script = 'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end';
    const result = await redis.eval(script, [slotKey], [bookingId]);
    return result === 1;
  }
  const owner = await redis.get(slotKey);
  if (owner === bookingId) {
    await redis.del(slotKey);
    return true;
  }
  return false;
}

/**
 * Extract date and time from booking:details for slot release.
 * Returns null if details are missing or malformed.
 */
export async function getBookingDateTime(
  redis: { get(key: string): Promise<any> },
  bookingId: string
): Promise<{ date: string; time: string } | null> {
  const raw = await redis.get("booking:details:" + bookingId);
  if (!raw) return null;
  const details: BookingDetails = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (details.date && details.time) return { date: details.date, time: details.time };
  return null;
}

/**
 * Verify a payment with YooKassa read-only GET API.
 * Returns the parsed payment body on success.
 * Throws on network/HTTP errors so callers can handle retries.
 */
export async function verifyYooKassaPayment(
  paymentId: string,
  shopId: string,
  secretKey: string
): Promise<any> {
  const res = await fetch(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(paymentId)}`, {
    headers: {
      Authorization: "Basic " + Buffer.from(`${shopId}:${secretKey}`).toString("base64"),
    },
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`YooKassa GET ${paymentId} returned ${res.status}`);
  }
  return res.json();
}

/**
 * Payment event types for audit history.
 */
export type PaymentEventType =
  | "payment.created"
  | "payment.succeeded"
  | "payment.canceled"
  | "refund.succeeded";

export interface PaymentEvent {
  type: PaymentEventType;
  paymentId: string;
  amount: string;
  currency: string;
  timestamp: string;
}

/**
 * Append a payment event to the booking's event history.
 * Only stores non-PII metadata: event type, payment ID, amount, timestamp.
 * TTL matches the booking data retention (90 days).
 */
export async function addPaymentEvent(
  redis: { lpush(key: string, value: string): Promise<any>; expire(key: string, ttl: number): Promise<any> },
  bookingId: string,
  event: PaymentEvent
): Promise<void> {
  const key = `booking:payment-events:${bookingId}`;
  await redis.lpush(key, JSON.stringify(event));
  await redis.expire(key, 86400 * 90);
}

/**
 * Retrieve all payment events for a booking (most recent first).
 * Safely skips malformed entries.
 */
export async function getPaymentEvents(
  redis: { lrange(key: string, start: number, stop: number): Promise<string[]> },
  bookingId: string
): Promise<PaymentEvent[]> {
  const key = `booking:payment-events:${bookingId}`;
  const raw = await redis.lrange(key, 0, -1);
  const events: PaymentEvent[] = [];
  for (const s of raw) {
    try {
      const parsed = JSON.parse(s);
      if (parsed && typeof parsed.type === "string") {
        events.push(parsed);
      }
    } catch {
      // skip malformed entry
    }
  }
  return events;
}

/**
 * Mark a booking as refunded.
 * Stores state under paid: prefix (overwriting "partial"/"completed") and
 * adds a refund event to the event history. Does NOT delete the confirmed
 * payment record or release the slot retroactively.
 */
export async function saveRefundState(
  redis: { set(key: string, value: any, opts?: any): Promise<any>; lpush(key: string, value: string): Promise<any>; expire(key: string, ttl: number): Promise<any> },
  bookingId: string,
  paymentId: string,
  amount: string,
  currency: string,
  paidAt?: string,
): Promise<void> {
  const refundState: PaymentState = {
    status: "refunded",
    ...(paidAt ? { paidAt } : {}),
    refundedAt: new Date().toISOString(),
    refundPaymentId: paymentId,
    telegram: null,
    emailPatient: null,
    emailDoctor: null,
  };
  await redis.set(`paid:${bookingId}`, JSON.stringify(refundState), { ex: 86400 * 90 });

  await addPaymentEvent(redis, bookingId, {
    type: "refund.succeeded",
    paymentId,
    amount,
    currency,
    timestamp: new Date().toISOString(),
  });
}

/**
 * Clean public reader — returns the paid state for a booking.
 * Returns null if no state exists.
 * Safe to call from request-store.ts without circular imports.
 */
export async function readPaidState(
  redis: { get(key: string): Promise<any> },
  bookingId: string
): Promise<{ status: "partial" | "completed" | "refunded"; paidAt?: string; refundedAt?: string } | null> {
  const raw = await redis.get(`paid:${bookingId}`);
  if (!raw) return null;
  const state = parsePaymentState(raw);
  if (!state) return raw === "1" ? { status: "completed", paidAt: undefined } : null;
  const { status, paidAt, refundedAt } = state;
  if (status === "refunded") return { status: "refunded", paidAt, refundedAt };
  return { status, paidAt };
}

/**
 * Clean public reader — returns cancelled payment ID or null.
 */
export async function readCancelledState(
  redis: { get(key: string): Promise<any> },
  bookingId: string
): Promise<string | null> {
  const val = await redis.get(`cancelled:${bookingId}`);
  return val && typeof val === "string" ? val : null;
}
