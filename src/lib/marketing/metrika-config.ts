import type { MetrikaConfig } from "../metrika-client";
import { SITE_URL } from "../site";

interface MetrikaCounter { id?: number | string; site?: string; }

function normaliseHost(value: string): string | null {
  try {
    const candidate = value.includes("://") ? value : `https://${value}`;
    return new URL(candidate).hostname.replace(/^www\./, "").toLowerCase();
  } catch { return null; }
}

export async function resolveYandexMetrikaConfig(token: string): Promise<MetrikaConfig | null> {
  const response = await fetch("https://api-metrika.yandex.net/management/v1/counters", {
    headers: { Authorization: `OAuth ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`metrika_counters_http_${response.status}`);
  const payload = await response.json() as { counters?: MetrikaCounter[] };
  const expectedHost = normaliseHost(SITE_URL);
  const counter = (payload.counters ?? []).find(item =>
    Boolean(item.id && item.site && normaliseHost(item.site) === expectedHost),
  );
  return counter?.id ? { token, counterId: String(counter.id) } : null;
}
