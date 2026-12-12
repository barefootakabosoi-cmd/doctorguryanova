import crypto from "crypto";

export interface PaymentState {
  status: "completed" | "partial";
  telegram: boolean;
  emailPatient: boolean;
  emailDoctor: boolean;
  jitsiRoom?: string;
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
  const room = `guryanova-${crypto.randomUUID().slice(0, 8)}`;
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
