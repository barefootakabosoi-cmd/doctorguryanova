import crypto from "crypto";

const API_URL = "https://api.direct.yandex.com/json/v501/keywordsresearch";
const TIMEOUT_MS = 10000;

export interface WordstatItem {
  Keyword: string;
  RegionIds: number[];
  AllDevices: "YES" | "NO";
  MobilePhones: "YES" | "NO";
  Tablets: "YES" | "NO";
  Desktops: "YES" | "NO";
}

type Presence = "YES" | "NO";

interface YandexResponse {
  result?: { HasSearchVolumeResults?: unknown };
  error?: { error_string?: string };
}

export function buildRequest(keywords: string[], regionIds: number[]): object {
  return {
    method: "hasSearchVolume",
    params: {
      SelectionCriteria: { Keywords: keywords, RegionIds: regionIds },
      FieldNames: ["Keyword", "RegionIds", "AllDevices", "MobilePhones", "Tablets", "Desktops"],
    },
  };
}

export function validateRegionIds(ids: number[]): string | null {
  if (ids.length === 0) return "regionIds must not be empty";
  const allNegative = ids.every((id) => id < 0);
  if (allNegative) return "regionIds must not be all negative";
  const hasZero = ids.includes(0);
  const hasNegative = ids.some((id) => id < 0);
  if (hasZero && hasNegative) return "regionIds cannot combine 0 with negative ids";
  return null;
}

export function parseResponse(raw: unknown): WordstatItem[] {
  const body = raw as YandexResponse;
  if (!body || body.error) {
    throw new Error(body?.error?.error_string || "Yandex API error");
  }
  const results = body.result?.HasSearchVolumeResults;
  if (!Array.isArray(results)) {
    throw new Error("Unexpected Yandex API response shape");
  }
  return results.map((rawItem: unknown) => {
    const item = rawItem as Record<string, unknown>;
    if (typeof item.Keyword !== "string" || !item.Keyword) {
      throw new Error("Missing Keyword in response item");
    }
    if (!Array.isArray(item.RegionIds) || item.RegionIds.some((id) => typeof id !== "number")) {
      throw new Error("Invalid RegionIds in response item");
    }
    const presence = (value: unknown, field: string): Presence => {
      if (value !== "YES" && value !== "NO") {
        throw new Error(`Invalid ${field} value "${String(value)}" — expected YES or NO`);
      }
      return value;
    };
    return {
      Keyword: item.Keyword,
      RegionIds: item.RegionIds,
      AllDevices: presence(item.AllDevices, "AllDevices"),
      MobilePhones: presence(item.MobilePhones, "MobilePhones"),
      Tablets: presence(item.Tablets, "Tablets"),
      Desktops: presence(item.Desktops, "Desktops"),
    };
  });
}

export async function fetchWordstat(token: string, keywords: string[], regionIds: number[]): Promise<WordstatItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
        "Accept-Language": "ru",
      },
      body: JSON.stringify(buildRequest(keywords, regionIds)),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Yandex API HTTP ${res.status}`);
    }
    return parseResponse(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

export function cacheKey(keywords: string[], regionIds: number[]): string {
  const sorted = [...keywords].sort();
  const regions = [...regionIds].sort((a, b) => a - b);
  const stable = JSON.stringify({ keywords: sorted, regionIds: regions });
  return `ws:${crypto.createHash("sha256").update(stable).digest("hex")}`;
}

export function prepareKeywords(raw: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const keyword of raw) {
    const trimmed = keyword.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}
