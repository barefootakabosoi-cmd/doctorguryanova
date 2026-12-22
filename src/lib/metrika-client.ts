// Minimal shared Yandex Metrika API client
// Server-only — used by marketing/metrika.ts and src/lib/metrika.ts

interface MetrikaConfig {
  token: string;
  counterId: string;
}

import { getIntegrationCredentials } from "@/lib/marketing/integration-vault";

let configCache: { value: MetrikaConfig | null; expiresAt: number } | null = null;

async function getConfig(): Promise<MetrikaConfig | null> {
  if (configCache && configCache.expiresAt > Date.now()) return configCache.value;
  const stored = await getIntegrationCredentials("yandex-metrika").catch(() => null);
  const token = stored?.token || process.env.YANDEX_METRIKA_TOKEN;
  const counterId = stored?.counterId || process.env.YANDEX_METRIKA_COUNTER_ID;
  const value = token && counterId ? { token, counterId } : null;
  configCache = { value, expiresAt: Date.now() + 30_000 };
  return value;
}

function hasConfig(): boolean {
  return Boolean(configCache?.value || (process.env.YANDEX_METRIKA_TOKEN && process.env.YANDEX_METRIKA_COUNTER_ID));
}

function combineSignals(...signals: AbortSignal[]): AbortSignal {
  const controller = new AbortController();
  for (const s of signals) {
    if (s.aborted) { controller.abort(s.reason); return controller.signal; }
    s.addEventListener("abort", () => controller.abort(s.reason), { once: true });
  }
  return controller.signal;
}

async function fetchMetrika<T>(
  path: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<{ data: T | null; error?: string }> {
  const cfg = await getConfig();
  if (!cfg) return { data: null, error: "not-configured" };

  const url = new URL(`https://api-metrika.yandex.net/${path}`);
  url.searchParams.set("id", cfg.counterId);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const mergedSignal = signal ? combineSignals(signal, controller.signal) : controller.signal;

  try {
    const res = await fetch(url.toString(), {
      headers: { Authorization: `OAuth ${cfg.token}` },
      signal: mergedSignal,
    });
    clearTimeout(timeout);

    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      const hint =
        res.status === 401 ? " (токен невалиден/просрочен)" :
        res.status === 403 ? " (нет доступа к счётчику)" :
        res.status === 400 ? " (проверь YANDEX_METRIKA_COUNTER_ID)" : "";
      return { data: null, error: `metrika-api ${res.status}${hint}: ${body.slice(0, 200)}` };
    }

    const json = await res.json();
    return { data: json as T };
  } catch (e: any) {
    clearTimeout(timeout);
    if (e?.name === "AbortError") return { data: null, error: "timeout: Metrika API не ответил за 15с" };
    return { data: null, error: `network-error: ${String(e?.message || e).slice(0, 200)}` };
  }
}

export { getConfig, hasConfig, combineSignals, fetchMetrika };
export type { MetrikaConfig };
