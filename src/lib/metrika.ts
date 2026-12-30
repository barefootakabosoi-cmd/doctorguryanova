// src/lib/metrika.ts
// Получение поисковых запросов из Яндекс.Метрики (API отчётов)
// Использует общий клиент из metrika-client.ts

import { fetchMetrika, getConfig } from "./metrika-client";
import type { MetrikaConfig } from "./metrika-client";

export interface SearchQuery {
  phrase: string;
  visits: number;
}

/**
 * Топ поисковые фразы, по которым приходили на сайт за последние N дней.
 * Возвращает [] если переменные YANDEX_METRIKA_TOKEN / YANDEX_METRIKA_COUNTER_ID не заданы —
 * деплой безопасен до их добавления в Vercel.
 */
export interface MetrikaResult {
  queries: SearchQuery[];
  /** Строка диагностики, если данные получить не удалось. */
  problem?: string;
}

/**
 * Детальная версия: различает «не настроено», «API ответил ошибкой» и «данных нет».
 * Нужна, чтобы на проде сразу видеть точную причину пустого дайджеста.
 */
export async function fetchSearchQueries(days = 14, limit = 50, configOverride?: MetrikaConfig | null): Promise<MetrikaResult> {
  const cfg = getConfig(configOverride);
  if (!cfg) {
    return { queries: [], problem: "not-configured: подключите Яндекс Метрику в центре интеграций" };
  }

  const endDate = new Date().toISOString().split("T")[0];
  const startDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .split("T")[0];

  const res = await fetchMetrika<{ data: Array<{ dimensions: Array<{ name: string }>; metrics: number[] }> }>(
    "stat/v1/data",
    {
      preset: "sources_search_phrases",
      date1: startDate,
      date2: endDate,
      metrics: "ym:s:visits",
      dimensions: "ym:s:searchPhrase",
      limit: String(limit),
      sort: "-ym:s:visits",
    },
    undefined,
    cfg,
  );

  if (res.error) {
    if (res.error === "not-configured") {
      return { queries: [], problem: "not-configured: подключите Яндекс Метрику в центре интеграций" };
    }
    console.error("[metrika] Ошибка API:", res.error);
    return { queries: [], problem: res.error };
  }

  const data = res.data;
  const queries: SearchQuery[] = (data?.data || [])
    .map((row: any) => ({
      phrase: String(row.dimensions?.[0]?.name ?? "").trim(),
      visits: Number(row.metrics?.[0] ?? 0),
    }))
    .filter((q: SearchQuery) => q.phrase && !q.phrase.startsWith("ym:") && q.visits > 0);

  console.log("[metrika] Получено запросов:", queries.length);
  if (queries.length === 0) {
    return { queries, problem: "empty: API ответил успешно, но поисковых фраз пока нет (мало трафика или счётчик установлен недавно)" };
  }
  return { queries };
}

/** Обратная совместимость: только список фраз, без диагностики. */
export async function getTopSearchQueries(days = 14, limit = 50, configOverride?: MetrikaConfig | null): Promise<SearchQuery[]> {
  const r = await fetchSearchQueries(days, limit, configOverride);
  return r.queries;
}
