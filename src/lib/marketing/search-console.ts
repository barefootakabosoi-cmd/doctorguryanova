import type { OAuthClientCredentials } from "../../../packages/ai-business-director-integration-lifecycle/src/credential-vault";
import type { MarketingPeriod, SearchQueryRow, SourceState } from "./types";
import { SITE_URL } from "@/lib/site";

export interface SearchProviderResult {
  rows: SearchQueryRow[];
  source: SourceState;
}

function dateDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

async function getAccessToken(credentials: OAuthClientCredentials): Promise<string> {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });

  if (!response.ok) throw new Error(`OAuth token refresh failed (HTTP ${response.status}).`);
  const payload = await response.json() as { access_token?: string };
  if (!payload.access_token) throw new Error("OAuth response did not contain an access token.");
  return payload.access_token;
}

export async function getGoogleSearchConsoleData(
  period: MarketingPeriod,
  credentials: OAuthClientCredentials | null,
): Promise<SearchProviderResult> {
  if (!credentials) {
    return {
      rows: [],
      source: {
        id: "google-search-console",
        label: "Google Search Console",
        status: "not-configured",
        message: "Подключите Google Search Console в центре интеграций AI Business Director.",
      },
    };
  }

  try {
    const accessToken = await getAccessToken(credentials);
    const expectedHost = new URL(SITE_URL).hostname.replace(/^www\\./, "");
    const allowedProperties = new Set([
      `sc-domain:${expectedHost}`,
      `https://${expectedHost}/`,
      `https://www.${expectedHost}/`,
    ]);
    const sitesResponse = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    if (!sitesResponse.ok) throw new Error(`Search Console sites API returned HTTP ${sitesResponse.status}.`);
    const sites = await sitesResponse.json() as { siteEntry?: Array<{ siteUrl?: string }> };
    const property = (sites.siteEntry ?? []).find(site =>
      typeof site.siteUrl === "string" && allowedProperties.has(site.siteUrl.toLowerCase()),
    );
    if (!property?.siteUrl) {
      return {
        rows: [],
        source: {
          id: "google-search-console",
          label: "Google Search Console",
          status: "error",
          message: "OAuth работает, но доступное свойство doctorguryanova.ru не найдено.",
        },
      };
    }

    const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;
    // Search Console final data is delayed. Use a complete window ending three days ago.
    const endDate = dateDaysAgo(3);
    const startDate = dateDaysAgo(days + 2);
    const encodedSite = encodeURIComponent(property.siteUrl);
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
      throw new Error(`Search Console API returned HTTP ${response.status}.`);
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
