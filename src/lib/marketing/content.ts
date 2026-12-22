// Content data from KV/blog-data + editorial plan in Redis marketing namespace
import type { ContentRow, ContentOpportunity, EditorialItem, ContentData, SourceState } from "./types";
import type { MarketingPeriod } from "./types";
import { getAllPosts } from "@/lib/blog-data";
import { getTopPagesWithSourceState } from "./metrika";
import { memo, invalidateCache } from "./cache";
import { getPeriodInfo } from "./period";
import { SITE_URL } from "@/lib/site";
import { Redis } from "@upstash/redis";

const CONTENT_CACHE_TTL = 120_000;
const EDITORIAL_PREFIX = "marketing:editorial:";
const SCAN_BATCH = 50;
const MAX_DECLINE_OPS = 20;

function getRedisClient(): Redis | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function sourceState(): SourceState {
  return { id: "content", label: "Контент", status: "ok", updatedAt: new Date().toISOString() };
}

function periodLabel(period: MarketingPeriod): string {
  const map: Record<MarketingPeriod, string> = { "7d": "7 дней", "30d": "30 дней", "90d": "90 дней" };
  return map[period];
}

function generateDeclineOpportunities(
  pageStats: Array<{ url: string; visits: number; previousVisits: number | null }>,
  base: string,
  period: MarketingPeriod,
): ContentOpportunity[] {
  const declines: Array<{ url: string; visits: number; previousVisits: number; decline: number }> = [];

  for (const ps of pageStats) {
    if (ps.previousVisits !== null && ps.previousVisits > 0 && ps.visits < ps.previousVisits) {
      declines.push({
        url: ps.url,
        visits: ps.visits,
        previousVisits: ps.previousVisits,
        decline: ps.previousVisits - ps.visits,
      });
    }
  }

  // Sort by absolute decline descending, take top 20
  declines.sort((a, b) => b.decline - a.decline);
  const top = declines.slice(0, MAX_DECLINE_OPS);

  return top.map((d) => {
    const path = d.url.replace(base, "") || "/";
    const pct = Math.round((d.decline / d.previousVisits) * 100);
    return {
      id: `decline-${path.replace(/[^a-z0-9]/gi, "-")}`.replace(/^-+/, ""),
      topic: "Проверить снижение трафика",
      reason: `За период ${periodLabel(period)}: ${d.visits} визитов (было ${d.previousVisits}, −${pct}%)`,
      kind: "update-article" as const,
      href: d.url,
      visits: d.visits,
    };
  });
}

export async function getContentData(
  period: MarketingPeriod
): Promise<ContentData> {
  const cacheKey = `content:data:${period}`;
  return memo(cacheKey, CONTENT_CACHE_TTL, async () => {
    const sources: SourceState[] = [sourceState()];

    const [posts, pageStatsResult, editorialItems] = await Promise.all([
      getAllPosts(),
      getTopPagesWithSourceState(period, 100),
      getEditorialPlan(),
    ]);
    const pageStats = pageStatsResult.pages;
    sources.push(pageStatsResult.sourceState);

    const base = SITE_URL.replace(/\/$/, "");
    const pageMap = new Map<string, { visits: number }>();
    for (const ps of pageStats) {
      pageMap.set(ps.url, { visits: ps.visits });
    }

    const articles: ContentRow[] = posts.map((post) => {
      const postUrl = `${base}/blog/${post.slug}`;
      const stats = pageMap.get(postUrl);
      return {
        slug: post.slug,
        title: post.title,
        url: postUrl,
        status: "published",
        publishedAt: post.publishedAt,
        updatedAt: post.updatedAt,
        keywords: post.keywords || [],
        visits: stats?.visits ?? null,
        searchVisits: null,
        conversions: null,
        relatedServices: [],
      };
    });

    // Opportunities derived solely from verifiable pageStats data.
    // Only pages with a real traffic decline (previousVisits > 0, visits < previousVisits)
    // produce an opportunity — no fabricated demand, frequency, conversions, or unrelated suggestions.
    const opportunities = generateDeclineOpportunities(pageStats, base, period);

    return { period: getPeriodInfo(period), sources, articles, opportunities, editorialPlan: editorialItems };
  });
}

// ---- Editorial Plan (Redis marketing namespace) ----

export async function getEditorialPlan(): Promise<EditorialItem[]> {
  const redis = getRedisClient();
  if (!redis) return [];

  try {
    const keys: string[] = [];
    let cursor = 0;
    do {
      const result = await redis.scan(cursor, { match: `${EDITORIAL_PREFIX}*`, count: SCAN_BATCH });
      cursor = Number(result[0]);
      keys.push(...result[1]);
    } while (cursor !== 0 && keys.length < 500);

    if (keys.length === 0) return [];

    const items: EditorialItem[] = [];
    for (const key of keys) {
      const raw = await redis.get(key);
      if (raw) {
        const item = typeof raw === "string" ? JSON.parse(raw) : raw;
        if (item && item.id) items.push(item);
      }
    }
    return items.sort((a, b) => new Date(a.plannedDate).getTime() - new Date(b.plannedDate).getTime());
  } catch {
    return [];
  }
}

export async function createEditorialItem(item: EditorialItem): Promise<EditorialItem> {
  const redis = getRedisClient();
  if (!redis) {
    throw new Error("Redis not configured");
  }
  const key = `${EDITORIAL_PREFIX}${item.id}`;
  await redis.set(key, JSON.stringify(item));
  invalidateCache("content:");
  return item;
}

export async function updateEditorialStatus(id: string, status: EditorialItem["status"]): Promise<EditorialItem | null> {
  const redis = getRedisClient();
  if (!redis) return null;

  const key = `${EDITORIAL_PREFIX}${id}`;
  const raw = await redis.get(key);
  if (!raw) return null;

  const item: EditorialItem = typeof raw === "string" ? JSON.parse(raw) : raw;
  item.status = status;
  await redis.set(key, JSON.stringify(item));
  invalidateCache("content:");
  return item;
}

export function clearContentCache(): void {
  invalidateCache("content:");
}
