// Server-only Yandex Metrika Reporting API wrapper
// Generic reporting — visits, users, pageviews, traffic sources, search phrases, goals
import type { MetricValue, TrafficSourceRow, SearchQueryRow, SourceState } from "./types";
import { memo, invalidateCache } from "./cache";
import { getPeriodInfo } from "./period";
import { fetchSearchQueries } from "@/lib/metrika";
import { fetchMetrika, getConfig } from "@/lib/metrika-client";
import type { MetrikaConfig } from "@/lib/metrika-client";
import type { MetrikaConfig } from "@/lib/metrika-client";
import type { MarketingPeriod } from "./types";

const METRIKA_CACHE_TTL = 120_000; // 2 min

// Normalised traffic source names: EN canonical → { label, Russian aliases }
const SOURCE_MAP: Record<string, { label: string; aliases: string[] }> = {
  search:  { label: "Поисковые системы",  aliases: ["search", "organic", "поисковые системы", "поиск", "organic search"] },
  direct:  { label: "Прямые заходы",      aliases: ["direct", "прямые заходы", "прямой"] },
  social:  { label: "Соцсети",            aliases: ["social", "social networks", "социальные сети", "соцсети"] },
  ad:      { label: "Реклама",            aliases: ["ad", "advertising", "advert", "реклама", "контекстная реклама", "yandex direct", "direct advertising", "banner"] },
  referral:{ label: "Переходы с сайтов",  aliases: ["referral", "referral links", "link", "переходы с сайтов", "ссылки"] },
  internal:{ label: "Внутренние",         aliases: ["internal", "внутренние"] },
};

export function normaliseSource(name: string): { id: string; label: string } {
  const n = name.toLowerCase().trim();
  for (const [id, info] of Object.entries(SOURCE_MAP)) {
    if (info.aliases.includes(n)) return { id, label: info.label };
  }
  // Return as-is with cleaned name
  return { id: n.replace(/[^a-z0-9]/g, "_"), label: name };
}

function sourceStateFromResult(error?: string, configOverride?: MetrikaConfig | null): SourceState {
  const cfg = getConfig(configOverride);
  if (!cfg) {
    return { id: "metrika", label: "Яндекс.Метрика", status: "not-configured", message: "Подключите Яндекс Метрику в центре интеграций AI Business Director." };
  }
  if (error) {
    return { id: "metrika", label: "Яндекс.Метрика", status: "error", message: error };
  }
  return { id: "metrika", label: "Яндекс.Метрика", status: "ok" };
}

interface MetrikaTotalsResponse { totals: number[]; total_rows: number; sampled?: boolean }
interface MetrikaDataResponse { data: Array<{ dimensions: Array<{ id?: string; name: string }>; metrics: number[] }>; totals: number[]; total_rows: number }

export async function getMetrics(
  period: MarketingPeriod,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<{
  visits: MetricValue;
  users: MetricValue;
  pageviews: MetricValue;
  searchVisits: MetricValue;
  directVisits: MetricValue;
  socialVisits: MetricValue;
  adVisits: MetricValue;
  trafficSources: TrafficSourceRow[];
  sourceState: SourceState;
}> {
  const pi = getPeriodInfo(period);
  const cfg = getConfig(configOverride);
  if (!cfg) return { ...emptyMetrics(configOverride), sourceState: sourceStateFromResult(undefined, configOverride) };

  const cacheKey = `metrika:metrics:${scopeKey}:${cfg.counterId}:${period}`;
  return memo(cacheKey, METRIKA_CACHE_TTL, async () => {
    const metrics = "ym:s:visits,ym:s:users,ym:s:pageviews";
    const dimensions = "ym:s:trafficSource";

    const allResults = await Promise.all([
      fetchMetrika<MetrikaTotalsResponse>("stat/v1/data", {
        date1: pi.currentStart, date2: pi.currentEnd, metrics,
      }, signal, cfg),
      fetchMetrika<MetrikaTotalsResponse>("stat/v1/data", {
        date1: pi.previousStart, date2: pi.previousEnd, metrics,
      }, signal, cfg),
      fetchMetrika<MetrikaDataResponse>("stat/v1/data", {
        date1: pi.currentStart, date2: pi.currentEnd, metrics, dimensions,
      }, signal, cfg),
      fetchMetrika<MetrikaDataResponse>("stat/v1/data", {
        date1: pi.previousStart, date2: pi.previousEnd, metrics, dimensions,
      }, signal, cfg),
    ]);

    const firstError = allResults.find(r => r.error || !r.data);
    if (firstError) {
      return { ...emptyMetrics(), sourceState: sourceStateFromResult(firstError.error || "Metrika API returned empty response", cfg) };
    }

    const [curRes, prevRes, curSourcesRes, prevSourcesRes] = allResults;

    const totals = curRes.data?.totals ?? [null, null, null];
    const prevTotals = prevRes.data?.totals ?? [null, null, null];

    const curSourceMap = normaliseSourceMap(curSourcesRes.data);
    const prevSourceMap = normaliseSourceMap(prevSourcesRes.data);

    const visits = metric(totals[0], prevTotals[0]);
    const users = metric(totals[1], prevTotals[1]);
    const pageviews = metric(totals[2], prevTotals[2]);

    const sources: TrafficSourceRow[] = Object.keys(SOURCE_MAP).map((key) => ({
      source: SOURCE_MAP[key].label,
      visits: curSourceMap[key] ?? 0,
      previousVisits: prevSourceMap[key] ?? null,
      changePct: prevSourceMap[key] != null && prevSourceMap[key] > 0
        ? Math.round(((curSourceMap[key] - prevSourceMap[key]) / prevSourceMap[key]) * 1000) / 10
        : null,
    }));

    const searchVisits = sourceMetric(curSourceMap, "search", prevSourceMap);
    const directVisits = sourceMetric(curSourceMap, "direct", prevSourceMap);
    const socialVisits = sourceMetric(curSourceMap, "social", prevSourceMap);
    const adVisits = sourceMetric(curSourceMap, "ad", prevSourceMap);

    return {
      visits, users, pageviews,
      searchVisits, directVisits, socialVisits, adVisits,
      trafficSources: sources,
      sourceState: sourceStateFromResult(undefined, cfg),
    };
  });
}

export async function getTrafficSources(
  period: MarketingPeriod,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<TrafficSourceRow[]> {
  const m = await getMetrics(period, signal, configOverride, scopeKey);
  return m.trafficSources;
}

export interface TopPagesData {
  pages: Array<{ url: string; visits: number; previousVisits: number | null; searchVisits: null }>;
  sourceState: SourceState;
}

export async function getTopPagesWithSourceState(
  period: MarketingPeriod,
  limit = 20,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<TopPagesData> {
  const pi = getPeriodInfo(period);
  const cfg = getConfig(configOverride);
  if (!cfg) return { pages: [], sourceState: sourceStateFromResult(undefined, configOverride) };
  const cacheKey = `metrika:topPages:${scopeKey}:${cfg.counterId}:${period}:${limit}:quality`;
  return memo(cacheKey, METRIKA_CACHE_TTL, async () => {
    const [curRes, prevRes] = await Promise.all([
      fetchMetrika<MetrikaDataResponse>("stat/v1/data", {
        date1: pi.currentStart, date2: pi.currentEnd,
        metrics: "ym:s:visits",
        dimensions: "ym:s:startURL",
        limit: String(limit),
        sort: "-ym:s:visits",
      }, signal, cfg),
      fetchMetrika<MetrikaDataResponse>("stat/v1/data", {
        date1: pi.previousStart, date2: pi.previousEnd,
        metrics: "ym:s:visits",
        dimensions: "ym:s:startURL",
        limit: String(limit),
        sort: "-ym:s:visits",
      }, signal, cfg),
    ]);

    const firstError = [curRes, prevRes].find(result => result.error || !result.data);
    if (firstError) {
      return {
        pages: [],
        sourceState: {
          ...sourceStateFromResult(firstError.error || "Metrika top-pages response was empty", cfg),
          id: "metrika-top-pages",
          label: "Яндекс.Метрика — статистика страниц",
        },
      };
    }

    const curMap = extractURLMap(curRes.data);
    const prevMap = extractURLMap(prevRes.data);
    const allURLs = [...new Set([...Object.keys(curMap), ...Object.keys(prevMap)])];
    const pages = allURLs.map((url) => ({
      url,
      visits: curMap[url] ?? 0,
      previousVisits: prevMap[url] ?? null,
      searchVisits: null as null,
    })).sort((a, b) => b.visits - a.visits);

    return {
      pages,
      sourceState: {
        ...sourceStateFromResult(undefined, cfg),
        id: "metrika-top-pages",
        label: "Яндекс.Метрика — статистика страниц",
        ...(pages.length === 0
          ? { status: "empty" as const, message: "Запрос к Метрике успешен, но страницы не возвращены." }
          : {}),
      },
    };
  });
}

export async function getTopPages(
  period: MarketingPeriod,
  limit = 20,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<Array<{ url: string; visits: number; previousVisits: number | null; searchVisits: null }>> {
  return (await getTopPagesWithSourceState(period, limit, signal, configOverride, scopeKey)).pages;
}

export async function getPageStats(
  period: MarketingPeriod,
  limit = 20,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<Array<{ url: string; visits: number; previousVisits: number | null; searchVisits: null }>> {
  return getTopPages(period, limit, signal, configOverride, scopeKey);
}

// ---- Goals ----

interface MetrikaGoal { id: number; name: string; type: string; goal_source?: string }
interface MetrikaGoalsResponse { goals: MetrikaGoal[] }

/** Только точные имена поддерживаемых целей, без fuzzy fallback. */
export function matchGoalName(rawName: string): "phone_click" | "booking_submit" | "booking_attempt" | "booking_created" | "payment_succeeded" | null {
  const name = rawName.trim().toLowerCase();
  if (name === "phone_click" || name === "phone click") return "phone_click";
  if (name === "booking_submit" || name === "booking submit") return "booking_submit";
  if (name === "booking_attempt" || name === "booking attempt") return "booking_attempt";
  if (name === "booking_created" || name === "booking created") return "booking_created";
  if (name === "payment_succeeded" || name === "payment succeeded") return "payment_succeeded";
  return null;
}

async function getGoalIds(signal?: AbortSignal, configOverride?: MetrikaConfig | null, scopeKey = "legacy"): Promise<{
  phoneClickId: number | null;
  bookingSubmitId: number | null;
  bookingAttemptId: number | null;
  bookingCreatedId: number | null;
  paymentSucceededId: number | null;
  error?: string;
}> {
  const cfg = getConfig(configOverride);
  if (!cfg) return { phoneClickId: null, bookingSubmitId: null, bookingAttemptId: null, bookingCreatedId: null, paymentSucceededId: null };

  const cacheKey = `metrika:goalIds:${scopeKey}:${cfg.counterId}`;
  return memo(cacheKey, 300_000, async () => {
    const res = await fetchMetrika<MetrikaGoalsResponse>("management/v1/counter/" + cfg.counterId + "/goals", {}, signal, cfg);
    if (res.error || !res.data?.goals) {
      return { phoneClickId: null, bookingSubmitId: null, bookingAttemptId: null, bookingCreatedId: null, paymentSucceededId: null, error: res.error || "Metrika API returned empty goals response" };
    }

    let phoneClickId: number | null = null;
    let bookingSubmitId: number | null = null;
    let bookingAttemptId: number | null = null;
    let bookingCreatedId: number | null = null;
    let paymentSucceededId: number | null = null;

    for (const g of res.data.goals) {
      const matched = matchGoalName(g.name);
      if (matched === "phone_click") phoneClickId = g.id;
      if (matched === "booking_submit") bookingSubmitId = g.id;
      if (matched === "booking_attempt") bookingAttemptId = g.id;
      if (matched === "booking_created") bookingCreatedId = g.id;
      if (matched === "payment_succeeded") paymentSucceededId = g.id;
    }

    return { phoneClickId, bookingSubmitId, bookingAttemptId, bookingCreatedId, paymentSucceededId };
  });
}

export async function getGoalConversions(
  period: MarketingPeriod,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<{
  phoneClicks: MetricValue;
  formSubmits: MetricValue;
  bookingsCreated: MetricValue;
  paymentsSucceeded: MetricValue;
  sourceState?: SourceState;
}> {
  const pi = getPeriodInfo(period);
  const cfg = getConfig(configOverride);
  if (!cfg) return { phoneClicks: emptyMetric(), formSubmits: emptyMetric(), bookingsCreated: emptyMetric(), paymentsSucceeded: emptyMetric(), sourceState: sourceStateFromResult(undefined, configOverride) };

  const goals = await getGoalIds(signal, cfg, scopeKey);
  if (goals.error) {
    return { phoneClicks: emptyMetric(), formSubmits: emptyMetric(), bookingsCreated: emptyMetric(), paymentsSucceeded: emptyMetric(), sourceState: sourceStateFromResult(goals.error, cfg) };
  }

  // Build ordered list of (goalId, key) for the API call
  const goalEntries: Array<{ id: number; key: "phoneClick" | "bookingSubmit" | "bookingAttempt" | "bookingCreated" | "paymentSucceeded" }> = [];
  if (goals.phoneClickId) goalEntries.push({ id: goals.phoneClickId, key: "phoneClick" });
  if (goals.bookingSubmitId) goalEntries.push({ id: goals.bookingSubmitId, key: "bookingSubmit" });
  if (goals.bookingAttemptId) goalEntries.push({ id: goals.bookingAttemptId, key: "bookingAttempt" });
  if (goals.bookingCreatedId) goalEntries.push({ id: goals.bookingCreatedId, key: "bookingCreated" });
  if (goals.paymentSucceededId) goalEntries.push({ id: goals.paymentSucceededId, key: "paymentSucceeded" });

  if (goalEntries.length === 0) {
    return { phoneClicks: emptyMetric(), formSubmits: emptyMetric(), bookingsCreated: emptyMetric(), paymentsSucceeded: emptyMetric() };
  }

  const metrics = goalEntries.map((e) => `ym:s:goal${e.id}visits`).join(",");

  const [curRes, prevRes] = await Promise.all([
    fetchMetrika<MetrikaTotalsResponse>("stat/v1/data", {
      date1: pi.currentStart, date2: pi.currentEnd, metrics,
    }, signal, cfg),
    fetchMetrika<MetrikaTotalsResponse>("stat/v1/data", {
      date1: pi.previousStart, date2: pi.previousEnd, metrics,
    }, signal, cfg),
  ]);

  const firstError = [curRes, prevRes].find(r => r.error || !r.data);
  if (firstError) {
    return { phoneClicks: emptyMetric(), formSubmits: emptyMetric(), bookingsCreated: emptyMetric(), paymentsSucceeded: emptyMetric(), sourceState: sourceStateFromResult(firstError.error || "Metrika API returned empty response", cfg) };
  }

  const curTotals = curRes.data?.totals ?? [];
  const prevTotals = prevRes?.data?.totals ?? [];

  function readMetric(idx: number): MetricValue {
    if (idx < curTotals.length && idx < prevTotals.length) {
      return metric(curTotals[idx], prevTotals[idx]);
    }
    return emptyMetric();
  }

  const result: Record<string, MetricValue> = {};
  goalEntries.forEach((e, i) => {
    result[e.key] = readMetric(i);
  });

  // Map: booking_attempt → formSubmits (минимальный diff, клиент отправляет booking_attempt)
  // booking_created → bookingsCreated
  // payment_succeeded → paymentsSucceeded
  return {
    phoneClicks: result.phoneClick ?? emptyMetric(),
    formSubmits: result.bookingAttempt ?? result.bookingSubmit ?? emptyMetric(),
    bookingsCreated: result.bookingCreated ?? emptyMetric(),
    paymentsSucceeded: result.paymentSucceeded ?? emptyMetric(),
  };
}

// ---- Search queries ----

export async function getSearchQueries(
  period: MarketingPeriod,
  limit = 30,
  signal?: AbortSignal,
  configOverride?: MetrikaConfig | null,
  scopeKey = "legacy",
): Promise<SearchQueryRow[]> {
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
  // Reuse existing fetchSearchQueries from src/lib/metrika.ts (safe — same preset, same API)
  // previousVisits = null because fetchSearchQueries doesn't support exact date ranges
  const cacheKey = `metrika:searchQueries:${scopeKey}:${configOverride?.counterId ?? "none"}:${period}`;
  return memo(cacheKey, METRIKA_CACHE_TTL, async () => {
    const result = await fetchSearchQueries(days, limit, configOverride);
    return result.queries
      .map((q) => ({
        phrase: q.phrase,
        source: "metrika" as const,
        visits: q.visits || 0,
        previousVisits: null,
        impressions: null,
        clicks: null,
        ctr: null,
        position: null,
        landingPage: null,
      }))
      .filter((q) => q.phrase && !q.phrase.startsWith("ym:") && q.visits > 0);
  });
}

// ---- Helpers ----

function metric(cur: unknown, prev: unknown): MetricValue {
  const c = cur != null ? Number(cur) : null;
  const p = prev != null ? Number(prev) : null;
  return {
    current: c,
    previous: p,
    changePct: c != null && p != null && p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null,
  };
}

export { metric as metricValue };

function emptyMetric(): MetricValue {
  return { current: null, previous: null, changePct: null };
}

function emptyMetrics(configOverride?: MetrikaConfig | null) {
  const e = emptyMetric();
  return {
    visits: e, users: e, pageviews: e,
    searchVisits: e, directVisits: e, socialVisits: e, adVisits: e,
    trafficSources: [],
    sourceState: sourceStateFromResult(undefined, configOverride),
  };
}

function normaliseSourceMap(data: MetrikaDataResponse | null | undefined): Record<string, number> {
  if (!data?.data) return {};
  const map: Record<string, number> = {};
  for (const row of data.data) {
    const rawId = row.dimensions?.[0]?.id;
    const rawName = String(row.dimensions?.[0]?.name ?? "");
    const sourceName = rawId != null ? String(rawId) : rawName;
    const visits = Number(row.metrics?.[0] ?? 0);
    const { id } = normaliseSource(sourceName.toLowerCase());
    map[id] = (map[id] || 0) + visits;
  }
  return map;
}

function extractURLMap(data: any): Record<string, number> {
  if (!data?.data) return {};
  const map: Record<string, number> = {};
  for (const row of data.data) {
    const url = String(row.dimensions?.[0]?.name ?? "").trim();
    const visits = Number(row.metrics?.[0] ?? 0);
    if (url) map[url] = (map[url] || 0) + visits;
  }
  return map;
}

function sourceMetric(map: Record<string, number>, key: string, prevMap: Record<string, number>): MetricValue {
  const c = map[key] ?? 0;
  const p = prevMap[key] ?? null;
  return {
    current: c,
    previous: p,
    changePct: p != null && p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null,
  };
}

export function clearMetrikaCache(): void {
  invalidateCache("metrika:");
}
