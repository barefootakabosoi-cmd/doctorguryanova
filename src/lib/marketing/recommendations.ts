// Recommendations engine — generates actionable suggestions from real data
import type { Recommendation, RecommendationStatus } from "./types";
import type { MarketingPeriod } from "./types";
import { getSeoData } from "./seo";
import { getContentData } from "./content";
import { readGeoData } from "@/lib/geo/geo-data";
import { generateGeoRecommendations } from "@/lib/geo/recommendations";
import { memo, invalidateCache } from "./cache";
import { Redis } from "@upstash/redis";
import type { SearchProviderCredentialAccess } from "./search-provider-access";

const REC_CACHE_TTL = 300_000;

let _redis: Redis | null = null;

function getRedis(): Redis | null {
  if (_redis) return _redis;
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
  _redis = new Redis({ url: process.env.KV_REST_API_URL, token: process.env.KV_REST_API_TOKEN });
  return _redis;
}

const REC_STATUS_PREFIX = "marketing:rec:status:";

export async function getRecommendations(
  period: MarketingPeriod,
  credentialAccess?: SearchProviderCredentialAccess,
): Promise<{ generatedAt: string; items: Recommendation[] }> {
  const cacheKey = `recommendations:data:${credentialAccess?.tenantId ?? "unscoped"}:${period}`;
  return memo(cacheKey, REC_CACHE_TTL, async () => {
    const [seoData, contentData, geoData] = await Promise.all([
      getSeoData(period, undefined, credentialAccess),
      getContentData(period),
      readGeoData().catch(() => null),
    ]);

    const savedStatuses = await loadSavedStatuses();
    const items: Recommendation[] = [];

    // SEO per-issue recommendations
    if (seoData.issues.length > 0) {
      const highPriority = seoData.issues.filter((i) => i.severity === "critical" || i.severity === "high");
      for (const issue of highPriority.slice(0, 5)) {
        items.push({
          id: `seo-${issue.id}`,
          kind: "seo",
          title: issue.title,
          reason: issue.description,
          href: issue.url,
          expectedEffect: issue.impact,
          priority: issue.severity === "critical" ? "high" : "medium",
          status: savedStatuses[`seo-${issue.id}`] || "new",
        });
      }
    }

    // Content: opportunities from factual traffic decline (current < previous)
    for (const opp of contentData.opportunities.slice(0, 10)) {
      items.push({
        id: `content-${opp.id}`,
        kind: "content",
        title: opp.topic,
        reason: opp.reason,
        href: opp.href,
        expectedEffect: "",
        priority: "medium",
        status: savedStatuses[`content-${opp.id}`] || "new",
      });
    }


    // GEO recommendations from geo worker
    if (geoData?.recommendations) {
      for (const rec of geoData.recommendations) {
        items.push({
          ...rec,
          status: savedStatuses[rec.id] || "new",
        });
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      items,
    };
  });
}

async function loadSavedStatuses(): Promise<Record<string, RecommendationStatus>> {
  const redis = getRedis();
  if (!redis) return {};

  try {
    // bounded SCAN — not KEYS (O(N) on large datasets)
    const keys: string[] = [];
    let cursor = 0;
    do {
      const result = await redis.scan(cursor, { match: `${REC_STATUS_PREFIX}*`, count: 100 });
      cursor = Number(result[0]);
      keys.push(...result[1]);
    } while (cursor !== 0 && keys.length < 500);

    if (keys.length === 0) return {};

    const map: Record<string, string> = {};
    for (const key of keys) {
      const raw = await redis.get(key);
      if (raw) {
        const id = key.replace(REC_STATUS_PREFIX, "");
        map[id] = typeof raw === "string" ? raw : (raw as any).status || "new";
      }
    }
    return map as Record<string, RecommendationStatus>;
  } catch {
    return {};
  }
}

export async function saveRecommendationStatus(
  id: string,
  status: Recommendation["status"]
): Promise<void> {
  const redis = getRedis();
  if (!redis) {
    throw new Error("Redis not configured — cannot save recommendation status");
  }
  if (id.length > 200) throw new Error("id слишком длинный (макс. 200 символов)");
  await redis.set(`${REC_STATUS_PREFIX}${id}`, status);
  invalidateCache("recommendations:");
}

export function clearRecommendationsCache(): void {
  invalidateCache("recommendations:");
}
