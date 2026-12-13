import type { GeoSummary, GeoCheck, GeoPageAudit, Recommendation } from "@/lib/marketing/types";

function pageToId(url: string): string {
  if (url === "/" || url === "") return "home";
  return url.replace(/^\//, "").replace(/[\/-]+/g, "-");
}

function pageToLabel(url: string): string {
  if (url === "/") return "Главная";
  return url.replace(/^\//, "").replace(/-/g, " ");
}

/**
 * Генерация рекомендаций на основе фактических данных GEO-проверок и аудита страниц.
 * Каждая рекомендация привязана к конкретной странице и содержит основание.
 * Без обещаний упоминаний. Без спекулятивных причин.
 */
export function generateGeoRecommendations(
  summary: GeoSummary,
  checks: GeoCheck[],
  audits: GeoPageAudit[],
): Recommendation[] {
  const recommendations: Recommendation[] = [];

  if (summary.checks === 0) {
    recommendations.push({
      id: "geo-start-checks",
      kind: "geo",
      title: "Начать ручные GEO-проверки",
      reason: "Нет ни одной GEO-проверки. Добавьте первую проверку через форму, чтобы увидеть статистику упоминаний в AI-поиске.",
      href: "/admin/marketing/geo",
      expectedEffect: "Появится базовая статистика упоминаний сайта и врача в AI-поиске.",
      priority: "high",
      status: "new",
    });
  }

  // Рекомендации на основе фактических результатов аудита страниц
  for (const audit of audits) {
    if (audit.status === "error") {
      recommendations.push({
        id: `geo-audit-error-${pageToId(audit.url)}`,
        kind: "geo",
        title: `Ошибка загрузки страницы ${pageToLabel(audit.url)}`,
        reason: `Страница ${audit.url} не загрузилась при аудите. ${audit.issues[0] || ""}`,
        href: audit.url,
        expectedEffect: "После исправления ошибки загрузки страница станет доступна для индексации AI-поиском.",
        priority: "high",
        status: "new",
      });
      continue;
    }

    for (const issue of audit.issues) {
      const idSuffix = issue
        .slice(0, 30)
        .replace(/\s+/g, "-")
        .replace(/[^a-zA-Zа-яА-Я0-9_-]/g, "");
      recommendations.push({
        id: `geo-audit-${pageToId(audit.url)}-${idSuffix}`,
        kind: "geo",
        title: `${pageToLabel(audit.url)}: ${issue.length > 60 ? issue.slice(0, 60) + "…" : issue}`,
        reason: `При аудите страницы ${audit.url} выявлено: ${issue}`,
        href: audit.url,
        expectedEffect: "Устранение проблемы может улучшить качество отображения страницы в AI-поиске, результат не гарантирован.",
        priority: "medium",
        status: "new",
      });
    }
  }

  return recommendations;
}
