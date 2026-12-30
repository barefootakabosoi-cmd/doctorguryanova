// Minimal shared Yandex Metrika API client
// Server-only — used by marketing/metrika.ts and src/lib/metrika.ts

interface MetrikaConfig {
  token: string;
  counterId: string;
}

function getConfig(override?: MetrikaConfig | null): MetrikaConfig | null {
  if (override !== undefined) return override;
  const token = process.env.YANDEX_METRIKA_TOKEN;
  const counterId = process.env.YANDEX_METRIKA_COUNTER_ID;
  if (!token || !counterId) return null;
  return { token, counterId };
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
  configOverride?: MetrikaConfig | null,
): Promise<{ data: T | null; error?: string }> {
  const cfg = getConfig(configOverride);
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

export { getConfig, combineSignals, fetchMetrika };
export type { MetrikaConfig };
