// Overview — aggregated marketing dashboard data
import type { OverviewData, SourceState, Insight } from "./types";
import type { MarketingPeriod } from "./types";
import { getPeriodInfo } from "./period";
import { getMetrics, getGoalConversions } from "./metrika";
import { getSeoData } from "./seo";
import { readGeoData } from "@/lib/geo/geo-data";
import { memo, invalidateCache } from "./cache";
import type { SearchProviderCredentialAccess } from "./search-provider-access";

const OVERVIEW_CACHE_TTL = 120_000;

export async function getOverviewData(period: MarketingPeriod, credentialAccess?: SearchProviderCredentialAccess): Promise<OverviewData> {
  const cacheKey = `overview:data:${credentialAccess?.tenantId ?? "unscoped"}:${period}`;
  return memo(cacheKey, OVERVIEW_CACHE_TTL, async () => {
    const pi = getPeriodInfo(period);
    const tenantScope = credentialAccess?.tenantId ?? "unscoped";
    const sources: SourceState[] = [];

    const [metricsResult, goals, seoData, geoData] = await Promise.all([
      credentialAccess
        ? credentialAccess.withYandexMetrika(config => getMetrics(period, undefined, config, tenantScope)).then(result => result ?? getMetrics(period, undefined, undefined, tenantScope))
        : getMetrics(period, undefined, undefined, tenantScope),
      credentialAccess
        ? credentialAccess.withYandexMetrika(config => getGoalConversions(period, undefined, config, tenantScope)).then(result => result ?? getGoalConversions(period, undefined, undefined, tenantScope))
        : getGoalConversions(period, undefined, undefined, tenantScope),
      getSeoData(period, undefined, credentialAccess).catch(() => null),
      readGeoData().catch(() => null),
    ]);

    sources.push(metricsResult.sourceState);

    // Geo source
    if (geoData) {
      for (const s of geoData.sources) {
        sources.push(s);
      }
    } else {
      sources.push({
        id: "geo",
        label: "GEO / Видимость в ИИ",
        status: "error",
        message: "Не удалось загрузить данные гео-присутствия",
      });
    }

    // Generate insights
    const insights: Insight[] = [];

    if (metricsResult.visits.current != null && metricsResult.visits.previous != null) {
      if (metricsResult.visits.changePct != null && metricsResult.visits.changePct > 10) {
        insights.push({
          kind: "positive",
          title: "Рост посещаемости",
          detail: `Визиты выросли на ${metricsResult.visits.changePct}% по сравнению с предыдущим периодом`,
        });
      } else if (metricsResult.visits.changePct != null && metricsResult.visits.changePct < -10) {
        insights.push({
          kind: "negative",
          title: "Падение посещаемости",
          detail: `Визиты снизились на ${Math.abs(metricsResult.visits.changePct)}% по сравнению с предыдущим периодом`,
        });
      }
    }

    if (metricsResult.searchVisits.current != null && metricsResult.visits.current != null && metricsResult.visits.current > 0) {
      const searchPct = Math.round((metricsResult.searchVisits.current / metricsResult.visits.current) * 100);
      insights.push({
        kind: "neutral",
        title: `Доля поискового трафика: ${searchPct}%`,
        detail: `Из ${metricsResult.visits.current} визитов ${metricsResult.searchVisits.current} пришли из поиска`,
      });
    }

    if (goals.phoneClicks.current != null && goals.phoneClicks.current > 0) {
      insights.push({
        kind: "positive",
        title: `${goals.phoneClicks.current} кликов по телефону`,
        detail: `Цель phone_click в Яндекс.Метрике (пред. период: ${goals.phoneClicks.previous ?? "—"})`,
      });
    }

    if (seoData && seoData.issues.length > 0) {
      const critical = seoData.issues.filter((i) => i.severity === "critical" || i.severity === "high");
      if (critical.length > 0) {
        insights.push({
          kind: "negative",
          title: `${critical.length} SEO-проблем${critical.length > 1 ? "" : "а"} требу${critical.length > 1 ? "ют" : "ет"} внимания`,
          detail: critical.map((i) => i.title).join("; "),
          href: "/admin/marketing/seo",
        });
      }
    }

    return {
      period: pi,
      sources,
      metrics: {
        visits: metricsResult.visits,
        users: metricsResult.users,
        pageviews: metricsResult.pageviews,
        searchVisits: metricsResult.searchVisits,
        directVisits: metricsResult.directVisits,
        socialVisits: metricsResult.socialVisits,
        adVisits: metricsResult.adVisits,
      },
      trafficSources: metricsResult.trafficSources,
      conversions: {
        phoneClicks: goals.phoneClicks,
        formSubmits: goals.formSubmits,
        bookingsCreated: goals.bookingsCreated,
        paymentsCreated: { current: null, previous: null, changePct: null },
        paymentsSucceeded: goals.paymentsSucceeded,
      },
      insights,
      geo: geoData?.summary ?? {
        checks: 0,
        queries: 0,
        siteMentionRate: null,
        siteLinkRate: null,
        sourcePages: 0,
        lastCheckedAt: null,
      },
    };
  });
}

export function clearOverviewCache(): void {
  invalidateCache("overview:");
}
