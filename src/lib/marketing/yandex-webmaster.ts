import type { SearchQueryRow } from "./types";
import type { SearchProviderResult } from "./search-console";
import { SITE_URL } from "@/lib/site";
import { getIntegrationCredentials } from "./integration-vault";

interface YandexHost {
  host_id?: string;
  ascii_host_url?: string;
  unicode_host_url?: string;
}

function hostMatches(host: YandexHost, siteUrl: string): boolean {
  try {
    const expected = new URL(siteUrl).hostname.replace(/^www\./, "");
    const candidate = host.ascii_host_url || host.unicode_host_url || "";
    return new URL(candidate).hostname.replace(/^www\./, "") === expected;
  } catch {
    return false;
  }
}

async function yandexGet<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Yandex Webmaster API вернул HTTP ${response.status}.`);
  return response.json() as Promise<T>;
}

export async function getYandexWebmasterData(): Promise<SearchProviderResult> {
  const stored = await getIntegrationCredentials("yandex-webmaster").catch(() => null);
  const token = stored?.token || process.env.YANDEX_WEBMASTER_TOKEN;
  const siteUrl = process.env.YANDEX_WEBMASTER_SITE_URL || SITE_URL;
  if (!token) {
    return {
      rows: [],
      source: {
        id: "yandex-webmaster",
        label: "Яндекс.Вебмастер",
        status: "not-configured",
        message: "Не задан YANDEX_WEBMASTER_TOKEN.",
      },
    };
  }

  try {
    const user = process.env.YANDEX_WEBMASTER_USER_ID
      ? { user_id: Number(process.env.YANDEX_WEBMASTER_USER_ID) }
      : await yandexGet<{ user_id?: number }>("https://api.webmaster.yandex.net/v4/user", token);
    if (!user.user_id || !Number.isFinite(user.user_id)) throw new Error("Не удалось определить user-id Яндекс.Вебмастера.");

    let hostId = process.env.YANDEX_WEBMASTER_HOST_ID;
    if (!hostId) {
      const hostsPayload = await yandexGet<{ hosts?: YandexHost[] }>(
        `https://api.webmaster.yandex.net/v4/user/${user.user_id}/hosts`,
        token,
      );
      const host = (hostsPayload.hosts || []).find(item => hostMatches(item, siteUrl));
      if (!host?.host_id) throw new Error("Сайт не найден среди подтверждённых площадок Яндекс.Вебмастера.");
      hostId = host.host_id;
    }

    const query = new URLSearchParams({
      order_by: "TOTAL_SHOWS",
      query_indicator: "TOTAL_SHOWS",
      limit: "500",
    });
    query.append("query_indicator", "TOTAL_CLICKS");
    query.append("query_indicator", "AVG_SHOW_POSITION");
    const payload = await yandexGet<{
      queries?: Array<{ query_text?: string; indicators?: Record<string, number> }>;
      date_from?: string;
      date_to?: string;
    }>(
      `https://api.webmaster.yandex.net/v4/user/${user.user_id}/hosts/${encodeURIComponent(hostId)}/search-queries/popular?${query.toString()}`,
      token,
    );

    const rows: SearchQueryRow[] = (payload.queries || []).flatMap(item => {
      if (typeof item.query_text !== "string" || !item.query_text.trim()) return [];
      const indicators = item.indicators || {};
      const impressions = Number(indicators.TOTAL_SHOWS);
      const clicks = Number(indicators.TOTAL_CLICKS);
      const position = Number(indicators.AVG_SHOW_POSITION);
      return [{
        phrase: item.query_text.slice(0, 300),
        source: "yandex-webmaster" as const,
        visits: null,
        previousVisits: null,
        impressions: Number.isFinite(impressions) ? impressions : null,
        clicks: Number.isFinite(clicks) ? clicks : null,
        ctr: Number.isFinite(impressions) && impressions > 0 && Number.isFinite(clicks) ? clicks / impressions : null,
        position: Number.isFinite(position) ? position : null,
        landingPage: null,
      }];
    });

    const range = payload.date_from && payload.date_to
      ? `${payload.date_from} — ${payload.date_to}`
      : "последняя неделя (период API)";
    return {
      rows,
      source: {
        id: "yandex-webmaster",
        label: "Яндекс.Вебмастер",
        status: rows.length > 0 ? "ok" : "empty",
        updatedAt: new Date().toISOString(),
        message: `Получены поисковые запросы за ${range}; API возвращает до 500 запросов, это не полный архив.`,
      },
    };
  } catch (error) {
    return {
      rows: [],
      source: {
        id: "yandex-webmaster",
        label: "Яндекс.Вебмастер",
        status: "error",
        message: error instanceof Error ? error.message.slice(0, 240) : "Yandex Webmaster request failed.",
      },
    };
  }
}
