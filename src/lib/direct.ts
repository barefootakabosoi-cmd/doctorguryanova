// Yandex Direct — read-only Reports API v1 client
// Official: POST /report/v1 (form-encoded CAMPAIGN_PERFORMANCE_REPORT)
// 200 = immediate TSV, 201/202 = report not ready → repeat POST with same body/headers
// НИКАКОГО GET-поллинга — только повторный POST согласно официальной документации
import type { CampaignRow, SourceState } from "./marketing/types";
import { getIntegrationCredentials } from "@/lib/marketing/integration-vault";

export interface DirectConfig { token: string; login?: string }

let directConfigCache: { value: DirectConfig | null; expiresAt: number } | null = null;

export async function getDirectConfig(): Promise<DirectConfig | null> {
  if (directConfigCache && directConfigCache.expiresAt > Date.now()) return directConfigCache.value;
  const stored = await getIntegrationCredentials("yandex-direct").catch(() => null);
  const token = stored?.token || process.env.YANDEX_DIRECT_TOKEN;
  const value = token ? { token, login: stored?.login || process.env.YANDEX_DIRECT_LOGIN } : null;
  directConfigCache = { value, expiresAt: Date.now() + 30_000 };
  return value;
}

export async function directSourceState(): Promise<SourceState> {
  const cfg = await getDirectConfig();
  if (!cfg) {
    return {
      id: "yandex-direct",
      label: "Яндекс.Директ",
      status: "not-configured",
      message: "YANDEX_DIRECT_TOKEN не задан — данные недоступны",
    };
  }
  return {
    id: "yandex-direct",
    label: "Яндекс.Директ",
    status: "partial",
    message: "credentials заданы, доступ проверяется при первом запросе",
  };
}

function buildRequestBody(dateFrom: string, dateTo: string): URLSearchParams {
  return new URLSearchParams({
    params: JSON.stringify({
      SelectionCriteria: { DateFrom: dateFrom, DateTo: dateTo },
      FieldNames: ["CampaignId", "CampaignName", "Cost", "Impressions", "Clicks"],
      ReportName: "Marketing Cabinet Report",
      ReportType: "CAMPAIGN_PERFORMANCE_REPORT",
      DateRangeType: "CUSTOM_DATE",
      Format: "TSV",
      IncludeVAT: "YES",
      IncludeDiscount: "NO",
    }),
  });
}

function buildHeaders(cfg: DirectConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${cfg.token}`,
    "Client-Login": cfg.login || "",
    "Accept-Language": "ru",
    "Content-Type": "application/x-www-form-urlencoded",
  };
}

/** Read retryIn header (HTTP headers are case-insensitive, check both common forms) */
export function getRetryInMs(headers: Headers): number {
  const raw = headers.get("retryIn") || headers.get("Retry-In");
  if (!raw) return 2000;
  const n = Number(raw);
  if (isNaN(n) || n <= 0) return 2000;
  // API возвращает секунды, но может быть в миллисекундах
  return n > 1000 ? n : n * 1000;
}

const MAX_POLL_RETRIES = 5;
const POLL_TIMEOUT_MS = 30_000;

async function directReportRequest(
  dateFrom: string,
  dateTo: string,
  signal?: AbortSignal
): Promise<{ tsv: string; error?: string }> {
  const cfg = await getDirectConfig();
  if (!cfg) return { tsv: "", error: "not-configured" };

  const body = buildRequestBody(dateFrom, dateTo);
  const headers = buildHeaders(cfg);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), POLL_TIMEOUT_MS);
  const mergedSignal = signal ? combineSignals(signal, controller.signal) : controller.signal;

  try {
    const res = await fetch("https://api.direct.yandex.com/report/v1", {
      method: "POST",
      headers,
      body: body.toString(),
      signal: mergedSignal,
    });

    // 200 — immediate TSV response
    if (res.status === 200) {
      clearTimeout(timeout);
      const tsv = await res.text();
      return { tsv };
    }

    // 201 or 202 — report not ready, repeat POST with same body/headers
    // НЕ очищаем timeout — он остаётся общим дедлайном на все повторы
    if (res.status === 201 || res.status === 202) {
      const retryMs = getRetryInMs(res.headers);
      return pollReportPOST(body, headers, retryMs, MAX_POLL_RETRIES, mergedSignal);
    }

    clearTimeout(timeout);
    const bodyText = (await res.text()).slice(0, 500);
    return { tsv: "", error: `direct-api HTTP ${res.status}: ${bodyText.slice(0, 300)}` };
  } catch (e: any) {
    clearTimeout(timeout);
    if (e?.name === "AbortError") return { tsv: "", error: "timeout: Direct API не ответил за 30с" };
    return { tsv: "", error: `network-error: ${String(e?.message || e).slice(0, 200)}` };
  }
}

/** Abortable sleep — прерывается если signal.aborted */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const timer = setTimeout(() => resolve(), ms);
    const onAbort = () => { clearTimeout(timer); reject(new DOMException("Aborted", "AbortError")); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Repeated POST polling — same endpoint, same body, same headers */
async function pollReportPOST(
  body: URLSearchParams,
  headers: Record<string, string>,
  retryMs: number,
  retriesLeft: number,
  signal: AbortSignal
): Promise<{ tsv: string; error?: string }> {
  if (retriesLeft <= 0) {
    return { tsv: "", error: "direct-api: превышено число попыток (201/202 → повторный POST)" };
  }

  try {
    // Bounded backoff + abortable sleep: не ждать дольше 10 секунд
    await abortableSleep(Math.min(retryMs, 10_000), signal);
    const res = await fetch("https://api.direct.yandex.com/report/v1", {
      method: "POST",
      headers,
      body: body.toString(),
      signal,
    });

    if (res.status === 200) {
      const tsv = await res.text();
      return { tsv };
    }

    if (res.status === 201 || res.status === 202) {
      const nextRetryMs = getRetryInMs(res.headers);
      return pollReportPOST(body, headers, nextRetryMs, retriesLeft - 1, signal);
    }

    const bodyText = (await res.text()).slice(0, 300);
    return { tsv: "", error: `direct-api poll HTTP ${res.status}: ${bodyText.slice(0, 200)}` };
  } catch (e: any) {
    return { tsv: "", error: `network-error POST: ${String(e?.message || e).slice(0, 200)}` };
  }
}

function combineSignals(...signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) { controller.abort(s.reason); return controller.signal; }
    s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

export async function getCampaignsReport(
  dateFrom: string,
  dateTo: string,
  signal?: AbortSignal
): Promise<{ campaigns: CampaignRow[]; totals: Omit<CampaignRow, "id" | "name"> | null; error?: string }> {
  const { tsv, error } = await directReportRequest(dateFrom, dateTo, signal);
  if (error) return { campaigns: [], totals: null, error };
  if (!tsv.trim()) return { campaigns: [], totals: null, error: "empty response" };
  return parseCampaignTSV(tsv);
}

export function parseCampaignTSV(tsv: string): {
  campaigns: CampaignRow[];
  totals: Omit<CampaignRow, "id" | "name"> | null;
} {
  const lines = tsv.split("\n").map((l) => l.replace(/\r$/, ""));
  const dataLines = lines.filter((l) => !l.startsWith("#") && l.trim().length > 0);
  if (dataLines.length < 2) return { campaigns: [], totals: null };

  const header = dataLines[0].split("\t").map((h) => h.replace(/^"|"$/g, "").trim());
  const colIndex: Record<string, number> = {};
  header.forEach((h, i) => { colIndex[h] = i; });

  const required = ["CampaignId", "Cost", "Impressions", "Clicks"];
  for (const r of required) {
    if (!(r in colIndex)) throw new Error(`direct: missing required column "${r}" in TSV`);
  }

  const campaigns: CampaignRow[] = [];
  let totalsRow: Omit<CampaignRow, "id" | "name"> | null = null;

  for (let i = 1; i < dataLines.length; i++) {
    const cols = dataLines[i].split("\t").map((c) => c.replace(/^"|"$/g, "").trim());
    if (cols.length !== header.length) continue;

    const campaignId = cols[colIndex["CampaignId"]];

    if (campaignId === "Итого" || campaignId === "Total" || campaignId === "") {
      const cost = parseMoney(cols[colIndex["Cost"]]);
      const impressions = parseIntNum(cols[colIndex["Impressions"]]);
      const clicks = parseIntNum(cols[colIndex["Clicks"]]);
      totalsRow = {
        cost, impressions, clicks,
        ctr: impressions != null && impressions > 0 && clicks != null
          ? Math.round(clicks / impressions * 10000 + 1e-9) / 100 : null,
        cpc: clicks != null && clicks > 0 && cost != null
          ? Math.round(cost / clicks * 100 + 1e-9) / 100 : null,
        conversions: null,
        cpa: null,
      };
      continue;
    }

    const cost = parseMoney(cols[colIndex["Cost"]]);
    const impressions = parseIntNum(cols[colIndex["Impressions"]]);
    const clicks = parseIntNum(cols[colIndex["Clicks"]]);
    const ctr = impressions != null && impressions > 0 && clicks != null
      ? Math.round(clicks / impressions * 10000 + 1e-9) / 100 : null;
    const cpc = clicks != null && clicks > 0 && cost != null
      ? Math.round(cost / clicks * 100 + 1e-9) / 100 : null;

    campaigns.push({
      id: campaignId,
      name: cols[colIndex["CampaignName"]] || campaignId,
      cost,
      impressions,
      clicks,
      ctr,
      cpc,
      conversions: null,
      cpa: null,
    });
  }

  return { campaigns, totals: totalsRow };
}

/** Parse monetary value: handles "1 234.50" or "1 234,50" → 1234.50 */
function parseMoney(v: string | undefined): number | null {
  if (v == null || v === "" || v === "-" || v === "—") return null;
  const normalized = v.replace(/\s/g, "").replace(",", ".");
  const n = Number(normalized);
  return isNaN(n) ? null : Math.round(n * 100) / 100;
}

function parseIntNum(v: string | undefined): number | null {
  if (v == null || v === "" || v === "-" || v === "—") return null;
  const n = Number(v.replace(/\s/g, ""));
  return isNaN(n) ? null : Math.round(n);
}
