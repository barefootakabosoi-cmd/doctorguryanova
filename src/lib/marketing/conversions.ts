// Conversions: safe Redis SCAN of booking:details:* and paid:*
// AGGREGATES ONLY — no PII returned to the client
//
// Разделение ответственности:
//   ConversionMetrics        — периодные значения (period); paymentsCreated = null
//   storedRecords            — текущие Redis-записи, без фильтрации по выбранному периоду
//   attribution.rows         — периодные агрегаты по utm_source (реальная UTM-атрибуция)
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

// ---------------------------------------------------------------------------
// UTM attribution helpers
// ---------------------------------------------------------------------------

/**
 * Проверяет, попадает ли ISO-дата в период по Europe/Moscow.
 *
 * Границы периода заданы как YYYY-MM-DD в московском времени.
 * Сравнение ведётся в UTC: обе даты переводятся в UTC через +03:00.
 * Никакого дополнительного сдвига не делается.
 */
function inMoscowPeriod(isoDate: string, startDate: string, endDate: string): boolean {
  const ms = new Date(isoDate).getTime();
  const start = new Date(`${startDate}T00:00:00+03:00`).getTime();
  const end = new Date(`${endDate}T23:59:59.999+03:00`).getTime();
  return ms >= start && ms <= end;
}

interface AttrInfo {
  source: string;
  landingPage: string;
  createdAt: string;
}

/** Извлекает utm_source, landingPage и createdAt из записи. Не возвращает PII. */
function extractAttr(raw: unknown): AttrInfo | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    try { obj = JSON.parse(raw); } catch { return null; }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;

  const createdAt = obj.createdAt;
  if (typeof createdAt !== "string" || !createdAt) return null;

  const attr = obj.attribution;
  if (!attr || typeof attr !== "object") {
    return { source: "Источник не указан", landingPage: "", createdAt };
  }
  const a = attr as Record<string, unknown>;
  const source = typeof a.utm_source === "string" && a.utm_source.trim()
    ? a.utm_source.trim()
    : "Источник не указан";
  const landingPage = typeof a.landingPage === "string" ? a.landingPage : "";
  return { source, landingPage, createdAt };
}

/** Извлекает paidAt из paid-записи (JSON-объект webhook) */
function parsePaymentRecord(raw: unknown): Record<string, unknown> | null {
  if (typeof raw === "string" && raw !== "true" && raw !== "false") {
    try {
      const value = JSON.parse(raw);
      return value && typeof value === "object" ? value as Record<string, unknown> : null;
    } catch { return null; }
  }
  return raw && typeof raw === "object" ? raw as Record<string, unknown> : null;
}

function extractPaidAt(raw: unknown): string | null {
  const obj = parsePaymentRecord(raw);
  return typeof obj?.paidAt === "string" ? obj.paidAt : null;
}

function extractRefundedAt(raw: unknown): string | null {
  const obj = parsePaymentRecord(raw);
  return typeof obj?.refundedAt === "string" ? obj.refundedAt : null;
}

function extractRequestState(raw: unknown, id: string): {
  id: string; createdAt: string; status: string;
} | null {
  const obj = parsePaymentRecord(raw);
  if (!obj || typeof obj.createdAt !== "string" || typeof obj.status !== "string") return null;
  return { id, createdAt: obj.createdAt, status: obj.status };
}

function extractRequestStatusEvents(raw: unknown, id: string): Array<{ id: string; timestamp: string; status: string }> {
  const obj = parsePaymentRecord(raw);
  if (!obj || typeof obj.status !== "string" || typeof obj.createdAt !== "string") return [];
  const history = Array.isArray(obj.statusHistory) ? obj.statusHistory : [];
  const events = history.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const event = item as Record<string, unknown>;
    if (typeof event.status !== "string" || typeof event.timestamp !== "string") return [];
    if (!Number.isFinite(Date.parse(event.timestamp))) return [];
    return [{ id, timestamp: event.timestamp, status: event.status }];
  });
  if (events.length > 0) return events;
  const timestamp = typeof obj.updatedAt === "string" ? obj.updatedAt : obj.createdAt;
  return [{ id, timestamp, status: obj.status }];
}

function getOrderAmount(raw: unknown): number | null {
  const obj = parsePaymentRecord(raw);
  const amount = Number(obj?.amount);
  if (!obj || obj.currency !== "RUB" || !Number.isFinite(amount) || amount < 0) return null;
  return amount;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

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

    // --- all-time stored records (unchanged semantics) ---
    let bookingsCount: number | null = null;
    let paidTotalKeys: number | null = null;
    let paidSuccessful: number | null = null;
    let paidTruncated = false;

    // --- attribution state (declare at function scope) ---
    let bookingTruncated = false;
    let requestTruncated = false;
    let bookingError = false;
    let requestError = false;
    let paidError = false;
    // bookingId → { source, landingPage, createdAt } (all records, not just period)
    const srcMap = new Map<string, AttrInfo>();
    const requestOnlyIds = new Set<string>();
    const requestIds = new Set<string>();
    const bookingIds = new Set<string>();
    // aggregated rows keyed by "source|||landingPage"
    const aggMap = new Map<string, { source: string; landingPage: string; requests: number; bookings: number; paid: number; revenueRub: number; revenueComplete: boolean }>();
    const requestRecords: Array<{ id: string; createdAt: string; status: string }> = [];
    const requestStatusEvents: Array<{ id: string; timestamp: string; status: string }> = [];
    const bookingCreatedRecords: Array<{ id: string; createdAt: string }> = [];
    const moneyEvents = new Map<string, { paid: boolean; refunded: boolean }>();
    const funnel = {
      requestsCreated: null as number | null,
      bookingsCreated: null as number | null,
      contacted: null as number | null,
      confirmed: null as number | null,
      consultationsCompleted: null as number | null,
      noShows: null as number | null,
      cancelled: null as number | null,
      paymentsSucceeded: null as number | null,
      refunds: null as number | null,
      revenueRub: null as number | null,
    };
    let periodPaidCount = 0;
    let periodRefundCount = 0;
    let periodRevenueRub = 0;
    let revenueComplete = true;


    const redis = getRedis();

    if (redis) {
      // ---- booking:details:* ----
      try {
        const bookingKeys = await scanKeys(redis, "booking:details:*");
        bookingTruncated = bookingKeys.length >= SCAN_CAP;

        if (bookingTruncated) {
          bookingsCount = null;
          sources.push({
            id: "redis-booking",
            label: "Бронирования (Redis)",
            status: "partial",
            message: `превышен лимит SCAN (${SCAN_CAP}) — точное число недоступно`,
          });
        } else {
          bookingsCount = bookingKeys.length;
          sources.push({ id: "redis-booking", label: "Бронирования (Redis)", status: bookingKeys.length > 0 ? "ok" : "empty" });

          if (bookingKeys.length > 0) {
            const values = await redis.mget(...bookingKeys);
            for (let i = 0; i < bookingKeys.length; i++) {
              const id = bookingKeys[i].slice("booking:details:".length);
              const info = extractAttr(values[i]);
              if (info) {
                srcMap.set(id, info);
                bookingCreatedRecords.push({ id, createdAt: info.createdAt });
                bookingIds.add(id);
              }
            }
          }
        }
      } catch {
        bookingError = true;
        bookingTruncated = true;
        sources.push({ id: "redis-booking", label: "Бронирования (Redis)", status: "error", message: "Ошибка SCAN booking:details" });
      }

      // ---- request:details:* (request-only обращения) ----
      try {
        const requestKeys = await scanKeys(redis, "request:details:*");
        requestTruncated = requestKeys.length >= SCAN_CAP;

        if (!requestTruncated && requestKeys.length > 0) {
          const values = await redis.mget(...requestKeys);
          for (let i = 0; i < requestKeys.length; i++) {
            const id = requestKeys[i].slice("request:details:".length);
            const info = extractAttr(values[i]);
            if (info) {
              srcMap.set(id, info);
              requestIds.add(id);
            }
            const state = extractRequestState(values[i], id);
            if (state) requestRecords.push(state);
            requestStatusEvents.push(...extractRequestStatusEvents(values[i], id));
          }
        }
        sources.push({
          id: "redis-request",
          label: "Заявки (Redis)",
          status: requestTruncated ? "partial" : requestKeys.length > 0 ? "ok" : "empty",
          ...(requestTruncated ? { message: `превышен лимит SCAN (${SCAN_CAP}) — атрибуция обращений неполная` } : {}),
        });
      } catch {
        requestError = true;
        requestTruncated = true;
        sources.push({
          id: "redis-request",
          label: "Заявки (Redis)",
          status: "error",
          message: "Ошибка SCAN request:details",
        });
      }

      // Request-only IDs are separated from actual bookings for truthful channel attribution.
      for (const id of requestIds) {
        if (!bookingIds.has(id)) requestOnlyIds.add(id);
      }

      // ---- period CRM funnel from request records (no patient fields are retained) ----
      if (!requestTruncated && !requestError) {
        const createdById = new Map<string, string>();
        for (const record of requestRecords) createdById.set(record.id, record.createdAt);
        // Use booking records as a compatibility fallback only when that scan
        // is complete. A truncated booking scan must not leak a partial count
        // into the request-created total.
        if (!bookingTruncated && !bookingError) {
          for (const record of bookingCreatedRecords) {
            if (!createdById.has(record.id)) createdById.set(record.id, record.createdAt);
          }
        }
        const periodCreated = [...createdById.values()].filter(createdAt =>
          inMoscowPeriod(createdAt, pi.currentStart, pi.currentEnd)
        );
        const periodStatusEvents = requestStatusEvents.filter(event =>
          inMoscowPeriod(event.timestamp, pi.currentStart, pi.currentEnd)
        );
        funnel.requestsCreated = periodCreated.length;
        funnel.bookingsCreated = !bookingTruncated && !bookingError
          ? bookingCreatedRecords.filter(record =>
              inMoscowPeriod(record.createdAt, pi.currentStart, pi.currentEnd)
            ).length
          : null;
        // Status metrics are counted by the date of the status transition,
        // not by the original request creation date.
        // Funnel stages count distinct requests reaching each stage during the
        // period, not raw status-history events (which may repeat for one request).
        const countDistinctRequestsAtStage = (status: string) =>
          new Set(periodStatusEvents.filter(event => event.status === status).map(event => event.id)).size;
        funnel.contacted = countDistinctRequestsAtStage("contacted");
        funnel.confirmed = countDistinctRequestsAtStage("confirmed");
        funnel.consultationsCompleted = countDistinctRequestsAtStage("completed");
        funnel.noShows = countDistinctRequestsAtStage("no_show");
        funnel.cancelled = countDistinctRequestsAtStage("cancelled");
      }

      // ---- aggregate bookings by source (period-filtered) ----
      for (const [bookingId, info] of srcMap) {
        if (!inMoscowPeriod(info.createdAt, pi.currentStart, pi.currentEnd)) continue;
        const key = `${info.source}|||${info.landingPage}`;
        const row = aggMap.get(key) ?? { source: info.source, landingPage: info.landingPage, requests: 0, bookings: 0, paid: 0, revenueRub: 0, revenueComplete: true };
        if (bookingIds.has(bookingId)) row.bookings++;
        else if (requestOnlyIds.has(bookingId)) row.requests++;
        aggMap.set(key, row);
      }

      // ---- paid:* (all-time storedRecords + period attribution) ----
      try {
        const paidKeys = await scanKeys(redis, "paid:*");
        paidTruncated = paidKeys.length >= SCAN_CAP;

        if (paidTruncated) {
          paidTotalKeys = null;
          paidSuccessful = null;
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
            for (let i = 0; i < paidKeys.length; i++) {
              const v = values[i];
              const completed = parsePaidValue(v).completed;
              if (completed) successCount++;

              const bookingId = paidKeys[i].slice("paid:".length);
              const paidAt = extractPaidAt(v);
              const refundedAt = extractRefundedAt(v);
              const paidInPeriod = Boolean(paidAt && inMoscowPeriod(paidAt, pi.currentStart, pi.currentEnd));
              const refundInPeriod = Boolean(refundedAt && inMoscowPeriod(refundedAt, pi.currentStart, pi.currentEnd));
              if (paidInPeriod) {
                periodPaidCount++;
                const eventState = moneyEvents.get(bookingId) || { paid: false, refunded: false };
                eventState.paid = true;
                moneyEvents.set(bookingId, eventState);
                const srcInfo = srcMap.get(bookingId);
                const source = srcInfo?.source ?? "Источник не указан";
                const landingPage = srcInfo?.landingPage ?? "";
                const key = `${source}|||${landingPage}`;
                const row = aggMap.get(key) ?? { source, landingPage, requests: 0, bookings: 0, paid: 0, revenueRub: 0, revenueComplete: true };
                // Keep the existing "paid" count limited to non-refunded payments.
                if (completed) row.paid++;
                aggMap.set(key, row);
              }
              if (refundInPeriod) {
                periodRefundCount++;
                const eventState = moneyEvents.get(bookingId) || { paid: false, refunded: false };
                eventState.refunded = true;
                moneyEvents.set(bookingId, eventState);
              }
            }
          }
          paidSuccessful = successCount;
          sources.push({ id: "redis-paid", label: "Оплаты (Redis)", status: paidKeys.length > 0 ? "ok" : "empty" });
        }
      } catch {
        paidError = true;
        paidTruncated = true;
        sources.push({ id: "redis-paid", label: "Оплаты (Redis)", status: "error", message: "Ошибка SCAN/MGET paid:*" });
      }

      // ---- period payment and refund amounts (RUB only) ----
      if (!paidTruncated && !paidError) {
        funnel.paymentsSucceeded = periodPaidCount;
        funnel.refunds = periodRefundCount;
        try {
          const moneyIds = [...moneyEvents.keys()];
          const orderValues = moneyIds.length > 0
            ? await redis.mget(...moneyIds.map(id => `booking:order:${id}`))
            : [];
          for (let i = 0; i < moneyIds.length; i++) {
            const bookingId = moneyIds[i];
            const eventState = moneyEvents.get(bookingId)!;
            const amount = getOrderAmount(orderValues[i]);
            const srcInfo = srcMap.get(bookingId);
            const source = srcInfo?.source ?? "Источник не указан";
            const landingPage = srcInfo?.landingPage ?? "";
            const key = `${source}|||${landingPage}`;
            const row = aggMap.get(key) ?? {
              source, landingPage, requests: 0, bookings: 0, paid: 0, revenueRub: 0, revenueComplete: true,
            };
            if (amount === null) {
              revenueComplete = false;
              row.revenueComplete = false;
              aggMap.set(key, row);
              continue;
            }
            const delta = (eventState.paid ? amount : 0) - (eventState.refunded ? amount : 0);
            periodRevenueRub += delta;
            row.revenueRub += delta;
            aggMap.set(key, row);
          }
          funnel.revenueRub = revenueComplete ? Math.round(periodRevenueRub * 100) / 100 : null;
        } catch {
          revenueComplete = false;
          funnel.revenueRub = null;
          notes.push("Не удалось получить суммы заказов из booking:order:* — выручка не рассчитывается.");
        }
      }

      // ---- notes ----
      notes.push(
        "bookings — текущие booking:details:* ключи в Redis, без фильтрации по выбранному периоду",
        "paymentStates — общее число paid:* ключей в Redis (включая маркеры создания 'true'); срок хранения до 90 дней после webhook",
        "paid — число успешных оплат среди paid:* по JSON webhook c status=completed|succeeded|paid|partial; срок хранения до 90 дней после webhook",
        "ConversionMetrics.paymentsCreated = null — нет надёжного источника",
        "Маркер 'true' в paid:* НЕ считается успешной оплатой — это запись о создании платежа",
        "status=partial считается успешной оплатой (создаётся ПОСЛЕ payment.succeeded, post-processing ещё не завершён)",
      );

      if (bookingTruncated || requestTruncated || paidTruncated) {
        const parts: string[] = [];
        if (bookingTruncated) parts.push("booking:details");
        if (requestTruncated) parts.push("request:details");
        if (paidTruncated) parts.push("paid");
        notes.push(`Превышен лимит SCAN (${SCAN_CAP}) для ${parts.join(", ")} — атрибуция может быть неполной`);
      }

      if (bookingError || requestError || paidError) {
        notes.push("Ошибка SCAN/MGET — данные атрибуции могут быть неполными или отсутствовать");
      }

      if (!bookingTruncated && !requestTruncated && !paidTruncated && !bookingError && !requestError && !paidError) {
        notes.push(
          "Атрибуция каналов: данные агрегированы по utm_source из booking:details:* и request:details:* за выбранный период (Europe/Moscow)",
          "attribution.rows.requests — request-only обращения без bookingId; attribution.rows.bookings — только реальные booking:details записи",
          "paid привязаны к bookingId — источник оплаты определяется по utm_source из booking:details",
        );
      }
    } else {
      for (const [id, label] of [
        ["redis-booking", "Бронирования (Redis)"],
        ["redis-request", "Заявки (Redis)"],
        ["redis-paid", "Оплаты (Redis)"],
      ]) {
        sources.push({
          id,
          label,
          status: "not-configured",
          message: "KV_REST_API_URL/KV_REST_API_TOKEN не заданы",
        });
      }
      notes.push("Redis не настроен — данные о бронированиях, оплатах и атрибуции недоступны");
    }

    const anyTruncation = bookingTruncated || requestTruncated || paidTruncated;
    const anyError = bookingError || requestError || paidError;

    // ConversionMetrics — периодные значения (period)
    // bookingsCreated и paymentsSucceeded приходят из Metrika (booking_created, payment_succeeded)
    // paymentsCreated = null (нет надёжного источника)
    const conversions: ConversionMetrics = {
      phoneClicks: goalConversions.phoneClicks,
      formSubmits: goalConversions.formSubmits,
      bookingsCreated: goalConversions.bookingsCreated,
      paymentsCreated: { current: null, previous: null, changePct: null },
      paymentsSucceeded: goalConversions.paymentsSucceeded,
    };

    const attributionConfigured = redis !== null && !bookingError && !requestError && !paidError && !bookingTruncated && !requestTruncated && !paidTruncated;
    let attributionMessage = "";
    if (!redis) {
      attributionMessage = "Атрибуция каналов не подключена — Redis не настроен. Для отслеживания источников настройте KV_REST_API_URL и KV_REST_API_TOKEN.";
    } else if (anyError) {
      const parts: string[] = [];
      if (bookingError) parts.push("booking:details");
      if (requestError) parts.push("request:details");
      if (paidError) parts.push("paid");
      attributionMessage = `Ошибка SCAN/MGET для ${parts.join(", ")} — атрибуция недоступна`;
    } else if (anyTruncation) {
      const parts: string[] = [];
      if (bookingTruncated) parts.push("booking:details");
      if (requestTruncated) parts.push("request:details");
      if (paidTruncated) parts.push("paid");
      attributionMessage = `Превышен лимит SCAN (${SCAN_CAP}) для ${parts.join(", ")} — данные атрибуции могут быть неполными`;
    }

    return {
      period: pi,
      sources,
      conversions,
      storedRecords: {
        bookings: bookingsCount,
        paid: paidSuccessful,
        paymentStates: paidTotalKeys,
      },
      funnel,
      attribution: {
        configured: attributionConfigured,
        message: attributionMessage,
        rows: Array.from(aggMap.values()).map(({ revenueComplete: _revenueComplete, ...row }) => ({
          ...row,
          revenueRub: _revenueComplete ? Math.round(row.revenueRub * 100) / 100 : null,
        })),
      },
      notes,
    };
  });
}

export function clearConversionsCache(): void {
  invalidateCache("conversions:");
}
