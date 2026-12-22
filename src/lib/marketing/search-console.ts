import type { MarketingPeriod, SearchQueryRow, SourceState } from "./types";
import { getPeriodInfo } from "./period";
import { getIntegrationCredentials } from "./integration-vault";

export interface SearchProviderResult {
  rows: SearchQueryRow[];
  source: SourceState;
}

let tokenCache: { accessToken: string; expiresAt: number } | null = null;

function dateDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

async function getAccessToken(): Promise<string> {
  const stored = await getIntegrationCredentials("google-search-console").catch(() => null);
  const clientId = stored?.clientId || process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID;
  const clientSecret = stored?.clientSecret || process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
  const refreshToken = stored?.refreshToken || process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error("Не заданы GOOGLE_SEARCH_CONSOLE_CLIENT_ID, CLIENT_SECRET и REFRESH_TOKEN.");
  }

  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.accessToken;
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`OAuth token refresh failed (HTTP ${response.status}).`);
  }

  const payload = await response.json() as { access_token?: string; expires_in?: number };
  if (!payload.access_token) throw new Error("OAuth response did not contain an access token.");
  tokenCache = {
    accessToken: payload.access_token,
    expiresAt: Date.now() + Math.max(60, payload.expires_in || 3600) * 1000,
  };
  return payload.access_token;
}

export async function getGoogleSearchConsoleData(period: MarketingPeriod): Promise<SearchProviderResult> {
  const siteUrl = (await getIntegrationCredentials("google-search-console").catch(() => null))?.siteUrl || process.env.GOOGLE_SEARCH_CONSOLE_SITE_URL || "https://doctorguryanova.ru/";
  const stored = await getIntegrationCredentials("google-search-console").catch(() => null);
  const configured = Boolean(
    (stored?.clientId || process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID) &&
    (stored?.clientSecret || process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET) &&
    (stored?.refreshToken || process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN)
  );

  if (!configured) {
    return {
      rows: [],
      source: {
        id: "google-search-console",
        label: "Google Search Console",
        status: "not-configured",
        message: "Требуются OAuth client ID, client secret, refresh token и доступ к свойству сайта.",
      },
    };
  }

  try {
    const accessToken = await getAccessToken();
    const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
    // Search Console final data is delayed. Use a complete window ending three days ago.
    const endDate = dateDaysAgo(3);
    const startDate = dateDaysAgo(days + 2);
    const encodedSite = encodeURIComponent(siteUrl);
    const response = await fetch(
      `https://www.googleapis.com/webmasters/v3/sites/${encodedSite}/searchAnalytics/query`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          startDate,
          endDate,
          dimensions: ["query"],
          type: "web",
          dataState: "final",
          rowLimit: 5000,
          startRow: 0,
        }),
        signal: AbortSignal.timeout(12_000),
        cache: "no-store",
      },
    );

    if (!response.ok) {
      return {
        rows: [],
        source: {
          id: "google-search-console",
          label: "Google Search Console",
          status: "error",
          message: `Search Console API вернул HTTP ${response.status}. Проверьте OAuth и права на свойство сайта.`,
        },
      };
    }

    const payload = await response.json() as {
      rows?: Array<{ keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }>;
    };
    const rawRows = Array.isArray(payload.rows) ? payload.rows : [];
    const rows: SearchQueryRow[] = rawRows.flatMap((row) => {
      const phrase = row.keys?.[0];
      if (typeof phrase !== "string" || !phrase.trim()) return [];
      return [{
        phrase: phrase.slice(0, 300),
        source: "google-search-console" as const,
        visits: null,
        previousVisits: null,
        impressions: Number.isFinite(row.impressions) ? Number(row.impressions) : null,
        clicks: Number.isFinite(row.clicks) ? Number(row.clicks) : null,
        ctr: Number.isFinite(row.ctr) ? Number(row.ctr) : null,
        position: Number.isFinite(row.position) ? Number(row.position) : null,
        landingPage: null,
      }];
    });

    return {
      rows,
      source: {
        id: "google-search-console",
        label: "Google Search Console",
        status: rows.length > 0 ? "ok" : "empty",
        updatedAt: new Date().toISOString(),
        message: `Финализированные данные за ${startDate} — ${endDate}; API может возвращать только наиболее значимые строки (лимит 5000).`,
      },
    };
  } catch (error) {
    return {
      rows: [],
      source: {
        id: "google-search-console",
        label: "Google Search Console",
        status: "error",
        message: error instanceof Error ? error.message.slice(0, 240) : "Search Console request failed.",
      },
    };
  }
}
