// Yandex Direct — read-only campaign data for marketing cabinet
import type { AdsData, SourceState, CampaignRow } from "./types";
import type { MarketingPeriod } from "./types";
import { getPeriodInfo } from "./period";
import { getDirectConfig, getCampaignsReport, directSourceState } from "@/lib/direct";
import { memo, invalidateCache } from "./cache";

const ADS_CACHE_TTL = 120_000;

export async function getAdsData(period: MarketingPeriod): Promise<AdsData> {
  const cacheKey = `ads:data:${period}`;
  return memo(cacheKey, ADS_CACHE_TTL, async () => {
    const pi = getPeriodInfo(period);
    const cfg = await getDirectConfig();
    let sources: SourceState[] = [await directSourceState()];

    if (!cfg) {
      return {
        period: pi,
        sources,
        campaigns: [],
        totals: null,
        message: "Яндекс.Директ не подключён — YANDEX_DIRECT_TOKEN не задан",
      };
    }

    const report = await getCampaignsReport(pi.currentStart, pi.currentEnd);

    if (report.error) {
      sources = [{ id: "yandex-direct", label: "Яндекс.Директ", status: "error", message: report.error }];
    } else {
      sources = [{ id: "yandex-direct", label: "Яндекс.Директ", status: "ok", message: "API отвечает" }];
    }

    return {
      period: pi,
      sources,
      campaigns: report.campaigns,
      totals: report.totals,
      message: report.campaigns.length > 0
        ? `Загружено ${report.campaigns.length} кампаний`
        : "Кампании не найдены за выбранный период",
    };
  });
}

export function clearAdsCache(): void {
  invalidateCache("ads:");
}
