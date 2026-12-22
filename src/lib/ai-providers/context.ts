// Data context builder — gathers real project data for AI context
import { getOverviewData } from "@/lib/marketing/overview";
import { getSeoData } from "@/lib/marketing/seo";
import { getContentData } from "@/lib/marketing/content";
import { getRecommendations } from "@/lib/marketing/recommendations";
import { getIntegrationsData } from "@/lib/marketing/integrations";
import { getConversionsData } from "@/lib/marketing/conversions";
import { getPublicSettings } from "./storage";
import type { SourceState } from "@/lib/marketing/types";
import { getSourceQuality, type SourceQuality } from "./source-quality";

export interface MarketingContext {
  period: string;
  overviewAvailable: boolean;
  overview: string;
  seoAvailable: boolean;
  seo: string;
  contentAvailable: boolean;
  content: string;
  conversionsAvailable: boolean;
  conversions: string;
  recommendationsAvailable: boolean;
  recommendations: string;
  integrationsAvailable: boolean;
  integrations: string;
  sourceQuality: Record<string, SourceQuality>;
  aiConfigured: boolean;
  aiProvider: string | null;
  generatedAt: string;
}

function addSourceQuality(
  target: Record<string, SourceQuality>,
  sources: SourceState[],
  hasData: (source: SourceState) => boolean | null = () => null,
): void {
  for (const source of sources) {
    target[source.id] = getSourceQuality(source, hasData(source));
  }
}

function hasMetricValue(value: { current: number | null; previous: number | null } | undefined): boolean {
  return value?.current != null || value?.previous != null;
}

export async function buildMarketingContext(period: string = "30d"): Promise<MarketingContext> {
  const p = period as "7d" | "30d" | "90d";
  const ai = await getPublicSettings();

  const ctx: MarketingContext = {
    period,
    overviewAvailable: false, overview: "",
    seoAvailable: false, seo: "",
    contentAvailable: false, content: "",
    conversionsAvailable: false, conversions: "",
    recommendationsAvailable: false, recommendations: "",
    integrationsAvailable: false, integrations: "",
    sourceQuality: {},
    aiConfigured: ai.configured, aiProvider: ai.providerId,
    generatedAt: new Date().toISOString(),
  };

  try {
    const overview = await getOverviewData(p);
    const metrika = overview.sources.find(s => s.id === "metrika");
    const hasOverviewMetrics = hasMetricValue(overview.metrics.visits)
      || hasMetricValue(overview.metrics.users)
      || hasMetricValue(overview.metrics.pageviews);
    ctx.overviewAvailable = metrika?.status === "ok" && hasOverviewMetrics;
    addSourceQuality(ctx.sourceQuality, overview.sources, source =>
      source.id === "metrika" ? hasOverviewMetrics : source.status === "ok");
    ctx.overview = JSON.stringify({
      visits: overview.metrics.visits, users: overview.metrics.users,
      pageviews: overview.metrics.pageviews, searchVisits: overview.metrics.searchVisits,
      sources: overview.trafficSources.slice(0, 10),
      insights: overview.insights.slice(0, 5), geo: overview.geo,
    });
  } catch {
    ctx.overview = "Метрика не подключена или данные недоступны";
    ctx.sourceQuality.overview = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["Не удалось получить обзор маркетинга."],
    };
  }

  try {
    const seo = await getSeoData(p);
    const crawl = seo.sources.find(s => s.id === "seo-crawl");
    const hasSeoData = seo.pages.length > 0 && (crawl?.status === "ok" || crawl?.status === "partial");
    ctx.seoAvailable = hasSeoData || seo.queries.length > 0;
    const hasGoogleQueries = seo.queries.some(query => query.source === "google-search-console");
    const hasYandexQueries = seo.queries.some(query => query.source === "yandex-webmaster");
    addSourceQuality(ctx.sourceQuality, seo.sources, source => {
      if (source.id === "seo-crawl") return hasSeoData;
      if (source.id === "google-search-console") return hasGoogleQueries;
      if (source.id === "yandex-webmaster") return hasYandexQueries;
      return false;
    });
    if (ctx.sourceQuality["google-search-console"]) {
      ctx.sourceQuality["google-search-console"].fresh = false;
      ctx.sourceQuality["google-search-console"].complete = null;
      ctx.sourceQuality["google-search-console"].details.push(
        "Используются только финализированные данные с задержкой примерно 3 дня; API ограничивает полноту возвращаемых строк."
      );
    }
    if (ctx.sourceQuality["yandex-webmaster"]) {
      ctx.sourceQuality["yandex-webmaster"].fresh = null;
      ctx.sourceQuality["yandex-webmaster"].complete = null;
      ctx.sourceQuality["yandex-webmaster"].details.push(
        "API предоставляет ограниченную выборку популярных запросов за последнюю неделю, а не полный архив."
      );
    }
    if (ctx.sourceQuality["seo-crawl"]) {
      const crawlQuality = ctx.sourceQuality["seo-crawl"];
      crawlQuality.complete = seo.pages.length >= 25 ? false : null;
      if (seo.pages.length >= 25) {
        crawlQuality.details.push("SEO-проверка ограничена выборкой до 25 страниц за один проход.");
      }
    }
    ctx.seo = JSON.stringify({
      queries: seo.queries?.slice(0, 20) || [],
      pages: seo.pages?.slice(0, 20) || [],
      issues: seo.issues?.slice(0, 10) || [],
      recommendations: seo.recommendations?.slice(0, 5) || [],
    });
  } catch {
    ctx.seo = "SEO-данные недоступны";
    ctx.sourceQuality["seo-crawl"] = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["SEO-аудит завершился ошибкой."],
    };
  }

  try {
    const content = await getContentData(p);
    const hasContent = content.articles.length > 0;
    ctx.contentAvailable = hasContent;
    addSourceQuality(ctx.sourceQuality, content.sources, source => {
      if (source.id === "content") return hasContent;
      if (source.id === "metrika-top-pages") return source.status === "ok" ? true : source.status === "empty" ? false : null;
      return null;
    });
    if (ctx.sourceQuality.content) {
      ctx.sourceQuality.content.complete = null;
      ctx.sourceQuality.content.details.push("Каталог опубликованных статей получен; статистика посещаемости страниц проверяется отдельным источником.");
    }
    ctx.sourceQuality["content-editorial"] = {
      configured: Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN),
      // getContentData does not expose a separate Redis request result for this list.
      requestSucceeded: null,
      dataReceived: content.editorialPlan.length > 0 ? true : null,
      fresh: null,
      complete: null,
      status: content.editorialPlan.length > 0 ? "ok" : "unknown",
      details: content.editorialPlan.length > 0
        ? ["План получен; актуальность и полнота записей не проверялись."]
        : ["Пустой план: запрос мог вернуть пустой список или скрыть ошибку Redis; состояние неизвестно."],
    };
    ctx.content = JSON.stringify({
      articlesCount: content.articles.length,
      topPages: content.articles.slice(0, 10).map(a => ({
        title: a.title, visits: a.visits, searchVisits: a.searchVisits
      })),
      opportunities: content.opportunities.slice(0, 5),
      editorialPlanCount: content.editorialPlan.length,
    });
  } catch {
    ctx.content = "Контентные данные недоступны";
    ctx.sourceQuality.content = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["Не удалось получить каталог контента."],
    };
  }

  try {
    const conv = await getConversionsData(p);
    const hasConversionData = Object.values(conv.conversions).some(hasMetricValue)
      || conv.storedRecords.bookings != null
      || conv.storedRecords.paid != null
      || conv.funnel.requestsCreated !== null
      || conv.attribution.rows.length > 0;
    ctx.conversionsAvailable = hasConversionData;
    addSourceQuality(ctx.sourceQuality, conv.sources, source => {
      if (source.id === "metrika") {
        return Object.values(conv.conversions).some(hasMetricValue);
      }
      if (source.id === "redis-booking") {
        return source.status === "partial" || (conv.storedRecords.bookings ?? 0) > 0
          ? true
          : source.status === "empty" ? false : null;
      }
      if (source.id === "redis-paid") {
        return source.status === "partial" || (conv.storedRecords.paid ?? 0) > 0
          ? true
          : source.status === "empty" ? false : null;
      }
      if (source.id === "redis-request") {
        return source.status === "partial" || conv.attribution.rows.length > 0
          ? true
          : source.status === "empty" ? false : null;
      }
      if (source.id === "metrika") return Object.values(conv.conversions).some(hasMetricValue);
      return source.status === "empty" ? false : null;
    });
    ctx.conversions = JSON.stringify({
      periodConversions: {
        phoneClicks: conv.conversions.phoneClicks.current,
        formSubmits: conv.conversions.formSubmits.current,
        bookingsCreated: conv.conversions.bookingsCreated.current,
        paymentsSucceeded: conv.conversions.paymentsSucceeded.current,
      },
      storedRecords: conv.storedRecords,
      funnel: conv.funnel,
      attribution: {
        configured: conv.attribution.configured,
        message: conv.attribution.message,
        rows: conv.attribution.rows.slice(0, 20),
      },
      sources: conv.sources,
      notes: conv.notes,
    });
  } catch {
    ctx.conversions = "Данные конверсий недоступны";
    ctx.sourceQuality.conversions = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["Не удалось получить данные конверсий."],
    };
  }

  try {
    const recs = await getRecommendations(p);
    ctx.recommendationsAvailable = true;
    ctx.recommendations = JSON.stringify((recs.items || []).slice(0, 10).map(r => ({
      title: r.title, priority: r.priority, status: r.status,
    })));
    ctx.sourceQuality.recommendations = {
      configured: true, requestSucceeded: true, dataReceived: (recs.items || []).length > 0,
      fresh: null, complete: null, status: (recs.items || []).length > 0 ? "ok" : "empty",
      details: (recs.items || []).length > 0
        ? ["Рекомендации получены; полнота зависит от доступности SEO, контента и GEO."]
        : ["Рекомендаций нет; полнота зависит от доступности SEO, контента и GEO."],
    };
  } catch {
    ctx.recommendations = "Рекомендации недоступны";
    ctx.sourceQuality.recommendations = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["Не удалось получить рекомендации."],
    };
  }

  try {
    const integrations = await getIntegrationsData();
    ctx.integrationsAvailable = integrations.integrations.some(i => i.status === "ok");
    for (const integration of integrations.integrations) {
      const quality = getSourceQuality(integration, false);
      // Integration status "partial" means credentials exist but no live
      // request has verified connectivity; unlike data-source partial scans.
      if (integration.status === "partial") quality.requestSucceeded = false;
      ctx.sourceQuality[`integration:${integration.id}`] = quality;
    }
    ctx.integrations = JSON.stringify(integrations.integrations.map(i => ({
      label: i.label, status: i.status, message: i.message,
    })));
  } catch {
    ctx.integrations = "Интеграции недоступны";
    ctx.sourceQuality.integrations = {
      configured: null, requestSucceeded: false, dataReceived: false,
      fresh: null, complete: false, status: "error",
      details: ["Не удалось получить состояние интеграций."],
    };
  }

  // Configuration is known independently from request outcome. Preserve that
  // fact when an upstream request fails, rather than downgrading it to unknown.
  const metrikaConfigured = Boolean(process.env.YANDEX_METRIKA_TOKEN && process.env.YANDEX_METRIKA_COUNTER_ID);
  const redisConfigured = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
  const gscConfigured = Boolean(
    process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID &&
    process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET &&
    process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN
  );
  const webmasterConfigured = Boolean(process.env.YANDEX_WEBMASTER_TOKEN);

  for (const id of ["metrika", "metrika-top-pages"]) {
    if (ctx.sourceQuality[id]) ctx.sourceQuality[id].configured = metrikaConfigured;
  }
  for (const id of ["redis-booking", "redis-request", "redis-paid", "content-editorial"]) {
    if (ctx.sourceQuality[id]) ctx.sourceQuality[id].configured = redisConfigured;
  }
  if (ctx.sourceQuality["google-search-console"]) {
    ctx.sourceQuality["google-search-console"].configured = gscConfigured;
  }
  if (ctx.sourceQuality["yandex-webmaster"]) {
    ctx.sourceQuality["yandex-webmaster"].configured = webmasterConfigured;
  }
  for (const id of ["seo-crawl", "content", "recommendations"]) {
    if (ctx.sourceQuality[id]) ctx.sourceQuality[id].configured = true;
  }

  return ctx;
}

export function buildSystemPrompt(ctx: MarketingContext): string {
  const hasData = ctx.overviewAvailable || ctx.seoAvailable || ctx.contentAvailable || ctx.conversionsAvailable;
  const quality = JSON.stringify(ctx.sourceQuality);
  return `Ты — ИИ-директор по маркетингу частной врачебной практики.
Сайт: doctorguryanova.ru — онлайн-консультации врача-невролога.

Твоя задача — анализировать реальные данные сайта и помогать с продвижением.

ВАЖНЫЕ ОГРАНИЧЕНИЯ:
- Ты НЕ врач и НЕ даёшь медицинские консультации.
- Ты НЕ пишешь медицинские статьи.
- Ты НЕ придумываешь статистику.
- Если данных нет — честно говори об этом.
- Не называй источник подключённым только по наличию credentials.
- Не утверждай, что данные свежие, если поле fresh не равно true.
- Не называй данные полными, если complete не равно true.
- Различай configured, requestSucceeded, dataReceived, fresh и complete.
- Данные со статусом partial можно использовать только с явным предупреждением об ограничениях.
- Если данные пусты, не превращай нулевое значение или отсутствие строк в доказательство отсутствия спроса.
- Все рекомендации должны основываться на предоставленных данных.
- Учитывай, что это частная практика с ограниченным бюджетом.
- Приоритет — органическое продвижение и точечная оптимизация.

${hasData ? "Вот текущие данные сайта для анализа (сгенерировано " + ctx.generatedAt + "):\n" : "Данные проекта пока недоступны. Отвечай на общие вопросы по маркетингу.\n"}
КАЧЕСТВО И ДОСТУПНОСТЬ ИСТОЧНИКОВ (JSON):
${quality}

${ctx.overviewAvailable ? "📊 ОБЗОР ПОСЕЩАЕМОСТИ:\n" + ctx.overview + "\n" : "📊 Надёжные данные о посещаемости недоступны.\n"}
${ctx.seoAvailable ? "🔍 SEO-ДАННЫЕ:\n" + ctx.seo + "\n" : "🔍 Проверенные SEO-данные недоступны или неполны.\n"}
${ctx.contentAvailable ? "📄 КОНТЕНТ:\n" + ctx.content + "\n" : ""}
${ctx.conversionsAvailable ? "🎯 КОНВЕРСИИ:\n" + ctx.conversions + "\n" : "🎯 Надёжные данные о конверсиях недоступны.\n"}
${ctx.recommendationsAvailable ? "💡 СУЩЕСТВУЮЩИЕ РЕКОМЕНДАЦИИ:\n" + ctx.recommendations + "\n" : ""}
${ctx.integrationsAvailable ? "🔌 ИНТЕГРАЦИИ:\n" + ctx.integrations + "\n" : "🔌 Ни одна интеграция пока не подтверждена реальным успешным запросом.\n"}

Формат ответа:
1. Сначала краткий вывод по ситуации.
2. Затем конкретные рекомендации с приоритетами.
3. Основание для каждой рекомендации (какие данные её подтверждают).
4. Если данных недостаточно — честно укажи это.`;
}
