// Data context builder — gathers real project data for AI context
import { getOverviewData } from "@/lib/marketing/overview";
import { getSeoData } from "@/lib/marketing/seo";
import { getContentData } from "@/lib/marketing/content";
import { getRecommendations } from "@/lib/marketing/recommendations";
import { getIntegrationsData } from "@/lib/marketing/integrations";
import { getConversionsData } from "@/lib/marketing/conversions";
import { getPublicSettings } from "./storage";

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
  aiConfigured: boolean;
  aiProvider: string | null;
  generatedAt: string;
}

export async function buildMarketingContext(period: string = "30d"): Promise<MarketingContext> {
  const p = period as any;
  const ai = await getPublicSettings();

  const ctx: MarketingContext = {
    period, overviewAvailable: false, overview: "",
    seoAvailable: false, seo: "",
    contentAvailable: false, content: "",
    conversionsAvailable: false, conversions: "",
    recommendationsAvailable: false, recommendations: "",
    integrationsAvailable: false, integrations: "",
    aiConfigured: ai.configured, aiProvider: ai.providerId,
    generatedAt: new Date().toISOString(),
  };

  try {
    const overview = await getOverviewData(p);
    const src = overview.sources.find(s => s.id === "metrika");
    ctx.overviewAvailable = src?.status === "ok";
    ctx.overview = JSON.stringify({
      visits: overview.metrics.visits, users: overview.metrics.users,
      pageviews: overview.metrics.pageviews, searchVisits: overview.metrics.searchVisits,
      sources: overview.trafficSources.slice(0, 10),
      insights: overview.insights.slice(0, 5), geo: overview.geo,
    });
  } catch { ctx.overview = "Метрика не подключена или данные недоступны"; }

  try {
    const seo = await getSeoData(p);
    ctx.seoAvailable = true;
    ctx.seo = JSON.stringify({
      queries: seo.queries?.slice(0, 20) || [],
      pages: seo.pages?.slice(0, 20) || [],
      issues: seo.issues?.slice(0, 10) || [],
      recommendations: seo.recommendations?.slice(0, 5) || [],
    });
  } catch { ctx.seo = "SEO-данные недоступны"; }

  try {
    const content = await getContentData(p);
    ctx.contentAvailable = true;
    ctx.content = JSON.stringify({
      articlesCount: content.articles?.length || 0,
      topPages: (content.articles || []).slice(0, 10).map(a => ({
        title: a.title, visits: a.visits, searchVisits: a.searchVisits
      })),
      opportunities: (content.opportunities || []).slice(0, 5),
    });
  } catch { ctx.content = "Контентные данные недоступны"; }

  try {
    const conv = await getConversionsData(p);
    ctx.conversionsAvailable = true;
    ctx.conversions = JSON.stringify({
      periodConversions: {
        phoneClicks: conv.conversions?.phoneClicks?.current,
        formSubmits: conv.conversions?.formSubmits?.current,
        bookingsCreated: conv.conversions?.bookingsCreated?.current,
        paymentsSucceeded: conv.conversions?.paymentsSucceeded?.current,
      },
      sources: conv.sources?.slice(0, 10) || [],
    });
  } catch { ctx.conversions = "Данные конверсий недоступны"; }

  try {
    const recs = await getRecommendations(p);
    ctx.recommendationsAvailable = true;
    ctx.recommendations = JSON.stringify((recs.items || []).slice(0, 10).map(r => ({
      title: r.title, priority: r.priority, status: r.status,
    })));
  } catch { ctx.recommendations = "Рекомендации недоступны"; }

  try {
    const integrations = await getIntegrationsData();
    ctx.integrationsAvailable = true;
    ctx.integrations = JSON.stringify((integrations.integrations || []).map(i => ({
      label: i.label, status: i.status, message: i.message,
    })));
  } catch { ctx.integrations = "Интеграции недоступны"; }

  return ctx;
}

export function buildSystemPrompt(ctx: MarketingContext): string {
  const hasData = ctx.overviewAvailable || ctx.seoAvailable || ctx.contentAvailable;
  return `Ты — ИИ-директор по маркетингу частной врачебной практики.
Сайт: doctorguryanova.ru — онлайн-консультации врача-невролога.

Твоя задача — анализировать реальные данные сайта и помогать с продвижением.

ВАЖНЫЕ ОГРАНИЧЕНИЯ:
- Ты НЕ врач и НЕ даёшь медицинские консультации.
- Ты НЕ пишешь медицинские статьи.
- Ты НЕ придумываешь статистику.
- Если данных нет — честно говори об этом.
- Все рекомендации должны основываться на предоставленных данных.
- Учитывай, что это частная практика с ограниченным бюджетом.
- Приоритет — органическое продвижение и точечная оптимизация.

${hasData ? "Вот текущие данные сайта для анализа (сгенерировано " + ctx.generatedAt + "):\n" : "Данные проекта пока недоступны. Отвечай на общие вопросы по маркетингу."}

${ctx.overviewAvailable ? "📊 ОБЗОР ПОСЕЩАЕМОСТИ:\n" + ctx.overview + "\n" : "📊 Метрика не подключена — данные о посещаемости недоступны.\n"}
${ctx.seoAvailable ? "🔍 SEO-ДАННЫЕ:\n" + ctx.seo + "\n" : ""}
${ctx.contentAvailable ? "📄 КОНТЕНТ:\n" + ctx.content + "\n" : ""}
${ctx.conversionsAvailable ? "🎯 КОНВЕРСИИ:\n" + ctx.conversions + "\n" : ""}
${ctx.recommendationsAvailable ? "💡 СУЩЕСТВУЮЩИЕ РЕКОМЕНДАЦИИ:\n" + ctx.recommendations + "\n" : ""}
${ctx.integrationsAvailable ? "🔌 ИНТЕГРАЦИИ:\n" + ctx.integrations + "\n" : "🔌 Нет данных об интеграциях.\n"}

Формат ответа:
1. Сначала краткий вывод по ситуации.
2. Затем конкретные рекомендации с приоритетами.
3. Основание для каждой рекомендации (какие данные её подтверждают).
4. Если данных недостаточно — честно укажи это.`;
}
