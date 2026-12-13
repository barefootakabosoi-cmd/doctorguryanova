import type { GeoPageAudit } from "@/lib/marketing/types";

export interface AuditOptions {
  timeoutMs?: number;
  cacheTtlMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_CACHE_TTL_MS = 300_000;

/** Кеш результатов аудита в памяти (in-process, сбрасывается при перезапуске) */
const auditCache = new Map<string, { result: GeoPageAudit; expiresAt: number }>();

// ---------------------------------------------------------------------------
// Список страниц для аудита
// ---------------------------------------------------------------------------
export const auditTargetPages: string[] = [
  "/",
  "/nevrologiya",
  "/refleksoterapiya",
  "/girudoterapiya",
  "/manualnaya-terapiya",
  "/osteopatiya",
  "/blog",
];

// ---------------------------------------------------------------------------
// Парсинг HTML — простые проверки без cheerio/jSDOM
// ---------------------------------------------------------------------------

function hasClearAnswer(html: string): boolean {
  // Извлекаем текстовое содержимое h1-h3, исключая HTML-теги
  const headerRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let match;
  while ((match = headerRegex.exec(html)) !== null) {
    const text = match[1].replace(/<[^>]+>/g, '').trim();
    if (/(?:лечение|симптом|причин|метод|показани|противопоказани)/i.test(text)) {
      return true;
    }
  }
  return false;
}

function hasAuthorMeta(html: string): boolean {
  return /<meta[^>]*name="author"[^>]*>/i.test(html);
}

function hasDates(html: string): boolean {
  return (
    /<time\b/i.test(html) ||
    /<meta[^>]*(?:date|published|modified|updated)[^>]*>/i.test(html) ||
    /itemprop="(?:datePublished|dateModified)"/i.test(html)
  );
}

function hasScientificSources(html: string): boolean {
  return (
    /(?:pubmed|doi\.org|ncbi|sciencedirect|springer|pmid|pmc)/i.test(html) ||
    /<a[^>]*href=["'][^"']*(?:pubmed|doi\.org|ncbi|sciencedirect)/i.test(html)
  );
}

function hasJsonLd(html: string): boolean {
  return /<script[^>]*type=["']application\/ld\+json["'][^>]*>/i.test(html);
}

function extractIssues(html: string): string[] {
  const issues: string[] = [];

  if (!hasClearAnswer(html)) {
    issues.push("Страница не содержит чёткого ответа на целевой запрос (не найдены заголовки h1-h3 с ключевыми словами)");
  }
  if (!hasAuthorMeta(html)) {
    issues.push("Отсутствует мета-тег author");
  }
  if (!hasDates(html)) {
    issues.push("Не найдены даты публикации/обновления");
  }
  if (!hasScientificSources(html)) {
    issues.push("Не найдены ссылки на научные источники (PubMed, DOI и др.)");
  }
  if (!hasJsonLd(html)) {
    issues.push("Отсутствует JSON-LD структурированные данные");
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Основная функция аудита
// ---------------------------------------------------------------------------

/**
 * Аудит одной страницы сайта — read-only fetch с таймаутом и кешем.
 * При ошибке загрузки возвращает статус "error".
 * В production не запускается; в тестах и dev — замокана.
 */
export async function auditPage(
  url: string,
  baseUrl: string,
  options?: AuditOptions,
): Promise<GeoPageAudit> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const cacheTtlMs = options?.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const fullUrl = `${baseUrl.replace(/\/$/, "")}${url}`;

  // Проверяем кеш
  const cached = auditCache.get(fullUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const response = await fetch(fullUrl, {
      signal: controller.signal,
      headers: { "User-Agent": "DoctorGuryanova-GEO-Audit/1.0" },
    });
    clearTimeout(timer);

    if (!response.ok) {
      return cacheAndReturn(fullUrl, cacheTtlMs, {
        url,
        status: "error",
        hasClearAnswer: null,
        hasAuthor: null,
        hasDates: null,
        hasSources: null,
        hasStructuredData: null,
        issues: [`HTTP ${response.status} ${response.statusText}`],
      });
    }

    const html = await response.text();

    return cacheAndReturn(fullUrl, cacheTtlMs, {
      url,
      status: "ok",
      hasClearAnswer: hasClearAnswer(html),
      hasAuthor: hasAuthorMeta(html),
      hasDates: hasDates(html),
      hasSources: hasScientificSources(html),
      hasStructuredData: hasJsonLd(html),
      issues: extractIssues(html),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return cacheAndReturn(fullUrl, cacheTtlMs, {
      url,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: [`Ошибка загрузки: ${message}`],
    });
  }
}

/** Аудит всех целевых страниц (параллельно) */
export async function auditAllTargetPages(
  baseUrl: string,
  options?: AuditOptions,
): Promise<GeoPageAudit[]> {
  const results = await Promise.allSettled(
    auditTargetPages.map((url) => auditPage(url, baseUrl, options)),
  );
  return results.map((r) =>
    r.status === "fulfilled" ? r.value : { url: "unknown", status: "error" as const, hasClearAnswer: null, hasAuthor: null, hasDates: null, hasSources: null, hasStructuredData: null, issues: ["Internal audit error"] },
  );
}

function cacheAndReturn(
  key: string,
  ttlMs: number,
  result: GeoPageAudit,
): GeoPageAudit {
  auditCache.set(key, { result, expiresAt: Date.now() + ttlMs });
  return result;
}

/** Очистить кеш аудита (для тестов) */
export function clearAuditCache(): void {
  auditCache.clear();
}
