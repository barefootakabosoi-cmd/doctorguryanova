export const REQUEST_STATUSES = ["new", "contacted", "confirmed", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export interface BookingRequestRecord {
  id: string;
  serviceId: string;
  date: string;
  time: string;
  name: string;
  phone: string;
  email: string;
  symptoms?: string;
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
}

export interface RequestRedis {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, options?: { ex?: number }): Promise<unknown>;
  scan(cursor: string | number, options: { match: string; count: number }): Promise<[string, string[]]>;
  mget(...keys: string[]): Promise<unknown[]>;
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

export async function createBookingRequest(
  redis: RequestRedis,
  input: Omit<BookingRequestRecord, "status" | "createdAt" | "updatedAt">,
): Promise<BookingRequestRecord> {
  const now = new Date().toISOString();
  const record: BookingRequestRecord = { ...input, status: "new", createdAt: now, updatedAt: now };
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
  return values
    .map(parseRecord)
    .filter((record): record is BookingRequestRecord => record !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updateBookingRequestStatus(
  redis: RequestRedis,
  id: string,
  status: RequestStatus,
): Promise<BookingRequestRecord | null> {
  const existing = parseRecord(await redis.get(`request:details:${id}`));
  if (!existing) return null;
  const updated = { ...existing, status, updatedAt: new Date().toISOString() };
  const remainingTtl = Math.max(300, Math.ceil((Date.parse(existing.createdAt) + 86400 * 90_000 - Date.now()) / 1000));
  await redis.set(`request:details:${id}`, JSON.stringify(updated), { ex: remainingTtl });
  return updated;
}
