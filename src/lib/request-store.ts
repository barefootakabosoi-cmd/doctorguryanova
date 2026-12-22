export const REQUEST_STATUSES = ["new", "contacted", "confirmed", "completed", "no_show", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type PaymentStatus = "not_required" | "pending" | "paid" | "cancelled" | "refunded";
export interface RequestStatusEvent {
  status: RequestStatus;
  timestamp: string;
}
export interface PaymentHistoryEvent {
  type: "payment.created" | "payment.succeeded" | "payment.canceled" | "refund.succeeded";
  paymentId: string;
  amount: string;
  currency: string;
  timestamp: string;
}

export interface BookingRequestRecord {
  id: string;
  serviceId: string;
  date: string;
  time: string;
  name: string;
  phone: string;
  email: string;
  // Анкета пациента
  reason: string;
  complaints: string;
  duration?: string;
  diagnoses?: string;
  medications?: string;
  examinations?: string;
  additional?: string;
  // Атрибуция
  attribution?: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    utm_term?: string;
    yclid?: string;
    landingPage?: string;
  };
  status: RequestStatus;
  createdAt: string;
  updatedAt: string;
  statusHistory?: RequestStatusEvent[];
  kind?: "request" | "booking";
  paymentStatus?: PaymentStatus;
  paymentUpdatedAt?: string;
  paymentEvents?: PaymentHistoryEvent[];
}

export interface RequestRedis {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ex?: number }): Promise<unknown>;
  scan(cursor: string | number, options: { match: string; count: number }): Promise<[string, string[]]>;
  mget(...keys: string[]): Promise<unknown[]>;
  lrange?(key: string, start: number, stop: number): Promise<string[]>;
}

function parseRecord(value: unknown): BookingRequestRecord | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Partial<BookingRequestRecord>;
  if (!record.id || !record.createdAt || !record.status) return null;
  return record as BookingRequestRecord;
}

export function resolvePaymentStatus(paidValue: unknown, cancelledValue: unknown): Pick<BookingRequestRecord, "paymentStatus" | "paymentUpdatedAt"> {
  let state: { status?: string; paidAt?: string; refundedAt?: string } | null = null;
  if (typeof paidValue === "string" && paidValue !== "1") {
    try { state = JSON.parse(paidValue); } catch { state = null; }
  } else if (paidValue && typeof paidValue === "object") {
    state = paidValue as { status?: string; paidAt?: string; refundedAt?: string };
  }
  if (state?.status === "refunded") {
    return { paymentStatus: "refunded", paymentUpdatedAt: state.refundedAt };
  }
  if (paidValue === "1" || state?.status === "completed" || state?.status === "partial") {
    return { paymentStatus: "paid", paymentUpdatedAt: state?.paidAt };
  }
  if (cancelledValue !== null && cancelledValue !== undefined) return { paymentStatus: "cancelled" };
  return { paymentStatus: "pending" };
}

export async function createBookingRequest(
  redis: RequestRedis,
  input: Omit<BookingRequestRecord, "status" | "createdAt" | "updatedAt">,
): Promise<BookingRequestRecord> {
  const now = new Date().toISOString();
  const record: BookingRequestRecord = {
    ...input,
    status: "new",
    createdAt: now,
    updatedAt: now,
    statusHistory: [{ status: "new", timestamp: now }],
  };
  await redis.set(`request:details:${record.id}`, JSON.stringify(record), { ex: 86400 * 90 });
  return record;
}

export async function listBookingRequests(redis: RequestRedis, limit = 100): Promise<BookingRequestRecord[]> {
  const keys: string[] = [];
  let cursor = "0";
  do {
    const [nextCursor, batch] = await redis.scan(cursor, { match: "request:details:*", count: 100 });
    keys.push(...batch);
    cursor = nextCursor;
  } while (cursor !== "0" && keys.length < limit);

  const selectedKeys = keys.slice(0, limit);
  if (selectedKeys.length === 0) return [];
  const values = await redis.mget(...selectedKeys);
  const records = values
    .map(parseRecord)
    .filter((record): record is BookingRequestRecord => record !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const paymentKeys = records.flatMap((record) => record.id.startsWith("NM-")
    ? [`paid:${record.id}`, `cancelled:${record.id}`]
    : []);
  const paymentValues = paymentKeys.length > 0 ? await redis.mget(...paymentKeys) : [];
  const paymentByKey = new Map(paymentKeys.map((key, index) => [key, paymentValues[index]]));
  return Promise.all(records.map(async (record) => {
    if (!record.id.startsWith("NM-")) {
      return { ...record, kind: "request" as const, paymentStatus: "not_required" as const };
    }
    let paymentEvents: PaymentHistoryEvent[] | undefined;
    if (redis.lrange) {
      const rawEvents = await redis.lrange(`booking:payment-events:${record.id}`, 0, 99);
      paymentEvents = rawEvents.flatMap((value) => {
        try {
          const event = JSON.parse(value) as PaymentHistoryEvent;
          return event.type && event.paymentId && event.timestamp ? [event] : [];
        } catch {
          return [];
        }
      });
    }
    return {
      ...record,
      kind: "booking" as const,
      ...resolvePaymentStatus(paymentByKey.get(`paid:${record.id}`), paymentByKey.get(`cancelled:${record.id}`)),
      paymentEvents,
    };
  }));
}

export async function updateBookingRequestStatus(
  redis: RequestRedis,
  id: string,
  status: RequestStatus,
): Promise<BookingRequestRecord | null> {
  const existing = parseRecord(await redis.get(`request:details:${id}`));
  if (!existing) return null;
  const now = new Date().toISOString();
  const statusHistory = [
    ...(existing.statusHistory || [{ status: existing.status, timestamp: existing.updatedAt || existing.createdAt }]),
    { status, timestamp: now },
  ].slice(-30);
  const updated = { ...existing, status, statusHistory, updatedAt: now };
  const remainingTtl = Math.max(300, Math.ceil((Date.parse(existing.createdAt) + 86400 * 90_000 - Date.now()) / 1000));
  await redis.set(`request:details:${id}`, JSON.stringify(updated), { ex: remainingTtl });
  return updated;
}
