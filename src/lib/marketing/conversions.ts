// Conversions: safe Redis SCAN of booking:details:* and paid:*
// AGGREGATES ONLY — no PII returned to the client
//
// Разделение ответственности:
//   ConversionMetrics — периодные значения (period); paymentsCreated/paymentsSucceeded = null
//   storedRecords      — текущие Redis-записи, без фильтрации по выбранному периоду
import type { StoredConversionData, ConversionMetrics, SourceState, MetricValue } from "./types";
import type { MarketingPeriod } from "./types";
import { getPeriodInfo } from "./period";
import { getGoalConversions } from "./metrika";
import { memo, invalidateCache } from "./cache";
import { Redis } from "@upstash/redis";

const CONV_CACHE_TTL = 120_000;
const SCAN_CAP = 2000;

/** Ленивый Redis client — создаётся только при наличии обоих credentials */
function getRedis(): Redis | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

/** SCAN with cursor — bounded, no KEYS */
async function scanKeys(redis: Redis, pattern: string, cap = SCAN_CAP): Promise<string[]> {
  const all: string[] = [];
  let cursor = 0;
  do {
    const [nextCursor, keys] = await redis.scan(cursor, { match: pattern, count: 100 });
    all.push(...keys);
    cursor = Number(nextCursor);
    if (all.length >= cap) break;
  } while (cursor !== 0);
  return all.slice(0, cap);
}

/**
 * Parse a paid:* record value into { completed: boolean }.
 *
 * Безопасное правило:
 *   - `true` / `"true"` = маркер создания от payment create — НЕ успешная оплата
 *   - JSON webhook c `status`/`state` = completed|succeeded|paid|partial = успешная оплата
 *     (partial создаётся ПОСЛЕ payment.succeeded и означает успех с незавершённым post-processing)
 *   - всё остальное = не успешная оплата
 */
export function parsePaidValue(raw: unknown): { completed: boolean } {
  // true / "true" — это маркер создания записи (payment create), не успех
  if (raw === true || raw === "true") return { completed: false };
  if (raw === false || raw === "false") return { completed: false };

  if (typeof raw === "string") {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") {
        const status = String(obj.status || obj.state || "").toLowerCase();
        return { completed: status === "completed" || status === "succeeded" || status === "paid" || status === "partial" };
      }
    } catch { /* not JSON — не успех */ }
    return { completed: false };
  }

  if (typeof raw === "object" && raw !== null) {
    const r = raw as Record<string, unknown>;
    const status = String(r.status || r.state || "").toLowerCase();
    return { completed: status === "completed" || status === "succeeded" || status === "paid" || status === "partial" };
  }

  return { completed: false };
}

export async function getConversionsData(period: MarketingPeriod): Promise<StoredConversionData> {
  const cacheKey = `conversions:data:${period}`;
  return memo(cacheKey, CONV_CACHE_TTL, async () => {
    const pi = getPeriodInfo(period);
    const sources: SourceState[] = [];
    const notes: string[] = [];

    const goalConversions = await getGoalConversions(period);
    if (goalConversions.sourceState) {
      sources.push(goalConversions.sourceState);
    }

    let bookingsCount: number | null = null;
    let paidTotalKeys: number | null = null;
    let paidSuccessful: number | null = null;
    let paidTruncated = false;

    const redis = getRedis();

    if (redis) {
      // booking:details:* — только подсчёт ключей
      try {
        const bookingKeys = await scanKeys(redis, "booking:details:*");
        if (bookingKeys.length >= SCAN_CAP) {
          bookingsCount = null;
          sources.push({
            id: "redis-booking",
            label: "Бронирования (Redis)",
            status: "partial",
            message: `превышен лимит SCAN (${SCAN_CAP}) — точное число недоступно`,
          });
        } else {
          bookingsCount = bookingKeys.length;
          sources.push({ id: "redis-booking", label: "Бронирования (Redis)", status: "ok" });
        }
      } catch {
        sources.push({ id: "redis-booking", label: "Бронирования (Redis)", status: "error", message: "Ошибка SCAN booking:details" });
      }

      // paid:* — total keys + успешные оплаты (bounded mget всех найденных ключей)
      try {
        const paidKeys = await scanKeys(redis, "paid:*");
        const truncated = paidKeys.length >= SCAN_CAP;

        if (truncated) {
          // При truncation не делаем mget — точное число недоступно
          paidTotalKeys = null;
          paidSuccessful = null;
          paidTruncated = true;
          sources.push({
            id: "redis-paid",
            label: "Оплаты (Redis)",
            status: "partial",
            message: `превышен лимит SCAN (${SCAN_CAP}) — точное число недоступно`,
          });
        } else {
          paidTotalKeys = paidKeys.length;
          let successCount = 0;
          if (paidKeys.length > 0) {
            const values = await redis.mget(...paidKeys);
            for (const v of values) {
              if (parsePaidValue(v).completed) successCount++;
            }
          }
          paidSuccessful = successCount;
          sources.push({ id: "redis-paid", label: "Оплаты (Redis)", status: "ok" });
        }
      } catch {
        sources.push({ id: "redis-paid", label: "Оплаты (Redis)", status: "error", message: "Ошибка SCAN/MGET paid:*" });
      }

      notes.push(
        "bookings — текущие booking:details:* ключи в Redis, без фильтрации по выбранному периоду",
        "paymentStates — общее число paid:* ключей в Redis (включая маркеры создания 'true'); срок хранения до 90 дней после webhook",
        "paid — число успешных оплат среди paid:* по JSON webhook c status=completed|succeeded|paid|partial; срок хранения до 90 дней после webhook",
        "ConversionMetrics.paymentsCreated/paymentsSucceeded = null — нет надёжных timestamps для выбранного периода",
        "Маркер 'true' в paid:* НЕ считается успешной оплатой — это запись о создании платежа",
        "status=partial считается успешной оплатой (создаётся ПОСЛЕ payment.succeeded, post-processing ещё не завершён)",
      );
      if (paidTruncated) {
        notes.push(`Превышен лимит SCAN (${SCAN_CAP}) для paid:* — точное число недоступно`);
      }
    } else {
      sources.push({ id: "redis-booking", label: "Бронирования (Redis)", status: "not-configured", message: "KV_REST_API_URL/KV_REST_API_TOKEN не заданы" });
      notes.push("Redis не настроен — данные о бронированиях и оплатах недоступны");
    }

    // ConversionMetrics — периодные значения (period)
    const conversions: ConversionMetrics = {
      phoneClicks: goalConversions.phoneClicks,
      formSubmits: goalConversions.formSubmits,
      bookingsCreated: { current: null, previous: null, changePct: null },
      paymentsCreated: { current: null, previous: null, changePct: null },
      paymentsSucceeded: { current: null, previous: null, changePct: null },
    };

    return {
      period: pi,
      sources,
      conversions,
      // storedRecords — текущие Redis-записи, без фильтрации по периоду
      storedRecords: {
        bookings: bookingsCount,
        paid: paidSuccessful,
        paymentStates: paidTotalKeys,
      },
      attribution: {
        configured: false,
        message: "Атрибуция каналов не подключена к booking:details — отслеживание источников не настроено",
        rows: [],
      },
      notes,
    };
  });
}

export function clearConversionsCache(): void {
  invalidateCache("conversions:");
}
