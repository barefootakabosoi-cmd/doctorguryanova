import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CheckResult = {
  provider: string;
  state: "healthy" | "missing_configuration" | "failed" | "not_checked";
  checkedAt: string;
  latencyMs?: number;
  safeCode?: string;
};

const timeout = (ms = 8_000) => AbortSignal.timeout(ms);

function result(provider: string, state: CheckResult["state"], started: number, safeCode?: string): CheckResult {
  return {
    provider,
    state,
    checkedAt: new Date().toISOString(),
    latencyMs: Date.now() - started,
    ...(safeCode ? { safeCode } : {}),
  };
}

async function checkGigaChat(): Promise<CheckResult> {
  const started = Date.now();
  const clientId = process.env.GIGACHAT_CLIENT_ID;
  const secret = process.env.GIGACHAT_CLIENT_SECRET;
  if (!clientId || !secret) return result("gigachat", "missing_configuration", started, "credentials_missing");

  try {
    // The existing site configuration stores the client secret in base64 form.
    const decodedSecret = Buffer.from(secret, "base64").toString("utf8");
    // GigaChat Authorization Key is Base64(Client ID:Client Secret).
    const credentials = Buffer.from(`${clientId}:${decodedSecret}`).toString("base64");
    const auth = await fetch("https://ngw.devices.sberbank.ru:9443/api/v2/oauth", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: `Basic ${credentials}`,
        RqUID: randomUUID(),
      },
      body: new URLSearchParams({ scope: process.env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS" }),
      signal: timeout(),
      cache: "no-store",
    });
    if (!auth.ok) return result("gigachat", "failed", started, `oauth_http_${auth.status}`);
    const tokenPayload = await auth.json() as { access_token?: string };
    if (!tokenPayload.access_token) return result("gigachat", "failed", started, "oauth_token_missing");

    // Models endpoint is read-only. No prompt or medical content is sent.
    const models = await fetch("https://api.giga.chat/v1/models", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: "application/json" },
      signal: timeout(),
      cache: "no-store",
    });
    return models.ok
      ? result("gigachat", "healthy", started)
      : result("gigachat", "failed", started, `models_http_${models.status}`);
  } catch (error) {
    return result("gigachat", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkMetrika(): Promise<CheckResult> {
  const started = Date.now();
  const counterId = process.env.YANDEX_METRIKA_COUNTER_ID;
  const token = process.env.YANDEX_METRIKA_TOKEN;
  if (!counterId || !token) return result("yandex_metrika", "missing_configuration", started, "credentials_missing");
  try {
    const response = await fetch(`https://api-metrika.yandex.net/management/v1/counter/${encodeURIComponent(counterId)}`, {
      headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
      signal: timeout(),
      cache: "no-store",
    });
    return response.ok
      ? result("yandex_metrika", "healthy", started)
      : result("yandex_metrika", "failed", started, `api_http_${response.status}`);
  } catch (error) {
    return result("yandex_metrika", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkYandexWebmaster(): Promise<CheckResult> {
  const started = Date.now();
  const token = process.env.YANDEX_WEBMASTER_TOKEN?.trim();
  if (!token) return result("yandex_webmaster", "missing_configuration", started, "oauth_token_missing");
  try {
    const userResponse = await fetch("https://api.webmaster.yandex.net/v4/user", {
      headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
      signal: timeout(),
      cache: "no-store",
    });
    if (!userResponse.ok) return result("yandex_webmaster", "failed", started, `user_api_http_${userResponse.status}`);
    const user = await userResponse.json() as { user_id?: number };
    if (!user.user_id || !Number.isFinite(user.user_id)) return result("yandex_webmaster", "failed", started, "user_id_missing");
    const hostsResponse = await fetch(`https://api.webmaster.yandex.net/v4/user/${user.user_id}/hosts`, {
      headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
      signal: timeout(),
      cache: "no-store",
    });
    if (!hostsResponse.ok) return result("yandex_webmaster", "failed", started, `hosts_api_http_${hostsResponse.status}`);
    const payload = await hostsResponse.json() as { hosts?: Array<{ ascii_host_url?: string; unicode_host_url?: string }> };
    const hasSite = (payload.hosts || []).some(host => {
      const candidate = host.ascii_host_url || host.unicode_host_url || "";
      try {
        const hostname = new URL(candidate).hostname.replace(/^www\./i, "");
        return hostname === "doctorguryanova.ru";
      } catch { return candidate.toLowerCase().includes("doctorguryanova.ru"); }
    });
    return hasSite
      ? result("yandex_webmaster", "healthy", started)
      : result("yandex_webmaster", "failed", started, "site_not_found_or_not_verified");
  } catch (error) {
    return result("yandex_webmaster", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkGoogleSearchConsole(): Promise<CheckResult> {
  const started = Date.now();
  const clientId = process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN;
  if (!clientId || !clientSecret || !refreshToken) {
    return result("google_search_console", "missing_configuration", started, "oauth_credentials_missing");
  }
  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: timeout(10_000),
      cache: "no-store",
    });
    if (!tokenResponse.ok) return result("google_search_console", "failed", started, `oauth_http_${tokenResponse.status}`);
    const tokenPayload = await tokenResponse.json() as { access_token?: string };
    if (!tokenPayload.access_token) return result("google_search_console", "failed", started, "oauth_access_token_missing");
    const sitesResponse = await fetch("https://www.googleapis.com/webmasters/v3/sites", {
      headers: { Authorization: `Bearer ${tokenPayload.access_token}`, Accept: "application/json" },
      signal: timeout(),
      cache: "no-store",
    });
    if (!sitesResponse.ok) return result("google_search_console", "failed", started, `sites_api_http_${sitesResponse.status}`);
    const sites = await sitesResponse.json() as { siteEntry?: Array<{ siteUrl?: string }> };
    const available = new Set((sites.siteEntry || []).map(item => (item.siteUrl || "").replace(/\/$/, "").toLowerCase()));
    const hasSite = available.has("https://doctorguryanova.ru") || available.has("https://www.doctorguryanova.ru") || available.has("sc-domain:doctorguryanova.ru");
    return hasSite
      ? result("google_search_console", "healthy", started)
      : result("google_search_console", "failed", started, "site_property_not_accessible");
  } catch (error) {
    return result("google_search_console", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkRedis(): Promise<CheckResult> {
  const started = Date.now();
  const clean = (value: string | undefined) => (value ?? "").trim().replace(/^["']|["']$/g, "");
  const url = clean(process.env.KV_REST_API_URL);
  // Match the credential used by the existing site first; read-only token is fallback only.
  const token = clean(process.env.KV_REST_API_TOKEN || process.env.KV_REST_API_READ_ONLY_TOKEN);
  if (!url || !token) return result("upstash_redis", "missing_configuration", started, "credentials_missing");
  try {
    const response = await fetch(`${url.replace(/\/$/, "")}/ping`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: timeout(),
      cache: "no-store",
    });
    if (!response.ok) return result("upstash_redis", "failed", started, `ping_http_${response.status}`);
    const payload = await response.json() as { result?: string };
    return payload.result === "PONG"
      ? result("upstash_redis", "healthy", started)
      : result("upstash_redis", "failed", started, "unexpected_ping_response");
  } catch (error) {
    return result("upstash_redis", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkTelegram(): Promise<CheckResult> {
  const started = Date.now();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return result("telegram", "missing_configuration", started, "bot_token_missing");
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: timeout(),
      cache: "no-store",
    });
    if (!response.ok) return result("telegram", "failed", started, `get_me_http_${response.status}`);
    const payload = await response.json() as { ok?: boolean };
    return payload.ok
      ? result("telegram", "healthy", started)
      : result("telegram", "failed", started, "telegram_api_rejected");
  } catch (error) {
    return result("telegram", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

async function checkGitHub(): Promise<CheckResult> {
  const started = Date.now();
  const token = process.env.AI_AGENT_GITHUB_TOKEN;
  const repository = (process.env.AI_AGENT_GITHUB_REPOSITORY ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^https:\/\/github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/^\/+|\/+$/g, "");
  if (!token || !repository) return result("github", "missing_configuration", started, "token_or_repository_missing");
  try {
    const response = await fetch(`https://api.github.com/repos/${repository}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      signal: timeout(),
      cache: "no-store",
    });
    return response.ok
      ? result("github", "healthy", started)
      : result("github", "failed", started, `repository_http_${response.status}`);
  } catch (error) {
    return result("github", "failed", started, error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network_error");
  }
}

export async function GET(request: NextRequest) {
  if (!getBusinessDirectorOwnerIdentity(request)) {
    return NextResponse.json({ error: "Unauthorized" }, {
      status: 401,
      headers: { "Cache-Control": "no-store" },
    });
  }

  // Read-only checks only: no messages, content generation, data mutations, or spending.
  const checks = await Promise.all([
    checkGigaChat(),
    checkMetrika(),
    checkYandexWebmaster(),
    checkGoogleSearchConsole(),
    checkRedis(),
    checkTelegram(),
    checkGitHub(),
  ]);

  return NextResponse.json({
    checkedAt: new Date().toISOString(),
    checks,
    execution: "disabled",
    sideEffects: false,
  }, { headers: { "Cache-Control": "no-store" } });
}
