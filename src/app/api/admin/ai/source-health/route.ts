import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { previewGuard } from "@/lib/preview-guard";
import { buildMarketingContext } from "@/lib/ai-providers/context";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const context = await buildMarketingContext("30d");
    const labels: Record<string, string> = {
      metrika: "Яндекс.Метрика — посещаемость",
      "metrika-top-pages": "Яндекс.Метрика — статистика страниц",
      "seo-crawl": "Технический SEO-обход",
      "google-search-console": "Google Search Console",
      "yandex-webmaster": "Яндекс.Вебмастер",
      content: "Каталог статей",
      "content-editorial": "Редакционный план",
      "redis-booking": "Бронирования",
      "redis-request": "Заявки",
      "redis-paid": "Оплаты",
      recommendations: "Маркетинговые рекомендации",
    };
    return NextResponse.json({
      generatedAt: context.generatedAt,
      sources: Object.entries(context.sourceQuality).map(([id, quality]) => ({
        id,
        label: labels[id] || id.replace(/^integration:/, "Интеграция: "),
        ...quality,
      })),
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" },
    });
  } catch {
    return NextResponse.json(
      { error: "Не удалось получить состояние источников." },
      { status: 503 },
    );
  }
}
