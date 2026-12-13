// Real limited crawl of production sitemap/robots/pages
// Reads live https://doctorguryanova.ru — no GSC/Webmaster API
import type { SeoIssue, PageRow, SearchQueryRow, SourceState, SeoData, Recommendation } from "./types";
import type { MarketingPeriod } from "./types";
import { memo, invalidateCache } from "./cache";
import { getPeriodInfo } from "./period";
import { SITE_URL } from "@/lib/site";
import { getPageStats, getSearchQueries } from "./metrika";

const SEO_CACHE_TTL = 300_000; // 5 min
const CRAWL_TIMEOUT = 10_000;

interface PageMeta {
  url: string;
  title: string | null;
  description: string | null;
  h1: string[];
  canonical: string | null;
  noindex: boolean;
  httpStatus: number;
  internalLinks: string[];
  hasJsonLd: boolean;
  xRobotsTag?: string;
}

interface SitemapEntry {
  url: string;
  lastmod: string | null;
}

// ---- Fetch helpers ----

async function fetchWithTimeout(url: string, timeoutMs = CRAWL_TIMEOUT): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string> }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "MarketingCabinet/1.0" } });
    clearTimeout(timeout);
    const text = await res.text();
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { ok: res.ok, status: res.status, text, headers };
  } catch (e: any) {
    clearTimeout(timeout);
    if (e?.name === "AbortError") return { ok: false, status: 0, text: "", headers: {} };
    return { ok: false, status: 0, text: "", headers: {} };
  }
}

function extractMeta(html: string, baseUrl: string, httpStatus: number, responseHeaders: Record<string, string>): PageMeta {
  const title = extractTagContent(html, "title");
  const description = extractMetaContent(html, "description");
  const h1 = extractAllTagContent(html, "h1");
  const canonical = normaliseUrl(extractLinkHref(html, "canonical"));
  const xRobots = (responseHeaders["x-robots-tag"] || "").toLowerCase();
  const metaRobots = extractMetaContent(html, "robots")?.toLowerCase() || "";
  const noindex = metaRobots.includes("noindex") || xRobots.includes("noindex");
  // JSON-LD: only valid JSON inside <script type="application/ld+json">
  let hasJsonLd = false;
  const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch;
  while ((ldMatch = ldRegex.exec(html)) !== null) {
    try {
      JSON.parse(ldMatch[1].trim());
      hasJsonLd = true;
      break;
    } catch {
      // not valid JSON — not counted as JSON-LD
    }
  }

  const links: string[] = [];
  const linkRegex = /<a[^>]+href=["']([^"']+)["']/gi;
  let match;
  while ((match = linkRegex.exec(html)) !== null) {
    const href = match[1].trim();
    if (href && !href.startsWith("#") && !href.startsWith("javascript:") && !href.startsWith("tel:") && !href.startsWith("mailto:")) {
      try {
        const absolute = new URL(href, baseUrl);
        const siteHost = new URL(SITE_URL).hostname;
        if (absolute.hostname === siteHost || absolute.hostname === `www.${siteHost}`) {
          const nu = normaliseUrl(absolute.href); if (nu) links.push(nu);
        }
      } catch { /* skip invalid */ }
    }
  }

  return { url: baseUrl, title, description, h1, canonical, noindex, httpStatus, internalLinks: [...new Set(links)], hasJsonLd, xRobotsTag: xRobots || undefined as string | undefined };
}

function normaliseUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    // Normalise trailing slash: remove for paths longer than 1 char, keep for "/"
    if (u.pathname.length > 1 && u.pathname.endsWith("/")) {
      u.pathname = u.pathname.replace(/\/+$/, "");
    }
    return u.href;
  } catch { return url; }
}

function extractTagContent(html: string, tag: string): string | null {
  const regex = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, "i");
  const match = html.match(regex);
  return match ? match[1].trim().slice(0, 300) : null;
}

function extractAllTagContent(html: string, tag: string): string[] {
  const regex = new RegExp(`<${tag}[^>]*>([^<]*)<\\/${tag}>`, "gi");
  const results: string[] = [];
  let match;
  while ((match = regex.exec(html)) !== null) {
    results.push(match[1].trim());
  }
  return results;
}

function extractMetaContent(html: string, name: string): string | null {
  const regex = new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]+content=["']([^"']*)["']`, "i");
  const match = html.match(regex);
  if (match) return match[1].trim().slice(0, 500);
  const regex2 = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:name|property)=["']${name}["']`, "i");
  const match2 = html.match(regex2);
  return match2 ? match2[1].trim().slice(0, 500) : null;
}

function extractLinkHref(html: string, rel: string): string | null {
  const regex = new RegExp(`<link[^>]+rel=["']${rel}["'][^>]+href=["']([^"']+)["']`, "i");
  const match = html.match(regex);
  if (match) return match[1].trim();
  const regex2 = new RegExp(`<link[^>]+href=["']([^"']+)["'][^>]+rel=["']${rel}["']`, "i");
  const match2 = html.match(regex2);
  return match2 ? match2[1].trim() : null;
}

// ---- Sitemap parsing ----

async function fetchSitemapUrls(): Promise<{ entries: SitemapEntry[]; error?: string }> {
  const base = SITE_URL.replace(/\/$/, "");
  const entries: SitemapEntry[] = [];
  let error: string | undefined;

  // Fetch robots.txt first
  const robots = await fetchWithTimeout(`${base}/robots.txt`, 5_000);
  if (!robots.ok && robots.status !== 0) {
    error = `robots.txt вернул HTTP ${robots.status}`;
  }

  if (robots.ok) {
    const sitemapMatch = robots.text.match(/Sitemap:\s*(\S+)/i);
    if (sitemapMatch) {
      const result = await parseSitemap(sitemapMatch[1].trim());
      entries.push(...result.entries);
      if (result.error) error = result.error;
    }
  }

  // Fallback to /sitemap.xml
  if (entries.length === 0) {
    const result = await parseSitemap(`${base}/sitemap.xml`);
    entries.push(...result.entries);
    if (result.error && !error) error = result.error;
  }

  // Ultimate fallback
  if (entries.length === 0) {
    const fallbackUrls = [
      `${base}/`, `${base}/blog`, `${base}/privacy`, `${base}/requisites`,
      `${base}/nevrologiya`, `${base}/refleksoterapiya`, `${base}/girudoterapiya`,
      `${base}/osteopatiya`, `${base}/manualnaya-terapiya`,
    ];
    for (const u of fallbackUrls) entries.push({ url: u, lastmod: null });
  }

  return { entries: [...new Map(entries.map((e) => [normaliseUrl(e.url) || e.url, e])).values()], error };
}

async function parseSitemap(sitemapUrl: string): Promise<{ entries: SitemapEntry[]; error?: string }> {
  const res = await fetchWithTimeout(sitemapUrl, 8_000);
  if (!res.ok) return { entries: [], error: res.status !== 0 ? `sitemap ${sitemapUrl} HTTP ${res.status}` : undefined };

  const entries: SitemapEntry[] = [];

  if (res.text.includes("<sitemapindex") || res.text.includes("<SitemapIndex")) {
    const locRegex = /<loc>([^<]+)<\/loc>/gi;
    let match;
    while ((match = locRegex.exec(res.text)) !== null) {
      const child = await parseSitemap(match[1].trim());
      entries.push(...child.entries);
    }
  } else {
    const locRegex = /<loc>([^<]+)<\/loc>/gi;
    const lastmodRegex = /<lastmod>([^<]+)<\/lastmod>/gi;
    const locs: string[] = [];
    const lastmods: string[] = [];
    let match;
    while ((match = locRegex.exec(res.text)) !== null) locs.push(match[1].trim());
    while ((match = lastmodRegex.exec(res.text)) !== null) lastmods.push(match[1].trim());
    for (let i = 0; i < locs.length; i++) {
      entries.push({ url: locs[i], lastmod: lastmods[i] || null });
    }
  }

  return { entries };
}

// ---- Crawl pages ----

async function crawlPages(urls: string[], maxPages = 25): Promise<PageMeta[]> {
  const pages: PageMeta[] = [];
  const toCrawl = urls.slice(0, maxPages);

  const results = await Promise.allSettled(
    toCrawl.map((url) =>
      fetchWithTimeout(url).then((res) => extractMeta(res.text, url, res.status, res.headers))
    )
  );

  for (const r of results) {
    if (r.status === "fulfilled") pages.push(r.value);
  }

  return pages;
}

// ---- URL classification ----

function classifyUrl(url: string): PageRow["type"] {
  const base = SITE_URL.replace(/\/$/, "");
  const path = url.replace(base, "").replace(/\/$/, "") || "/";

  if (path === "/") return "home";
  if (path.startsWith("/blog/")) return "article";
  if (["/blog", "/privacy", "/requisites"].includes(path)) return path === "/blog" ? "blog" : "legal";
  if (["/nevrologiya", "/refleksoterapiya", "/girudoterapiya", "/osteopatiya", "/manualnaya-terapiya"].includes(path)) return "service";
  return "other";
}

// ---- Public API ----

export async function crawlSitemap(
  signal?: AbortSignal
): Promise<{ entries: SitemapEntry[]; pages: PageMeta[]; error?: string }> {
  return memo("seo:crawl", SEO_CACHE_TTL, async () => {
    const { entries, error } = await fetchSitemapUrls();
    const urls = entries.map((e) => e.url);
    const pages = await crawlPages(urls);
    return { entries, pages, error };
  });
}

export async function getSeoData(
  period: MarketingPeriod,
  signal?: AbortSignal
): Promise<SeoData> {
  const cacheKey = `seo:data:${period}`;
  return memo(cacheKey, SEO_CACHE_TTL, async () => {
    const pi = getPeriodInfo(period);

    const sources: SourceState[] = [
      { id: "seo-crawl", label: "SEO-аудит", status: "ok", updatedAt: new Date().toISOString() },
      { id: "google-search-console", label: "Google Search Console", status: "not-configured", message: "GSC не подключён — данные недоступны" },
      { id: "yandex-webmaster", label: "Яндекс.Вебмастер", status: "not-configured", message: "Яндекс.Вебмастер не подключён — данные недоступны" },
    ];

    const [crawlResult, queries, pageStats] = await Promise.all([
      crawlSitemap(signal),
      getSearchQueries(period, 30, signal),
      getPageStats(period, 50, signal),
    ]);

    if (crawlResult.error) {
      sources[0] = { ...sources[0], status: "error", message: crawlResult.error };
    }

    const base = SITE_URL.replace(/\/$/, "");

    // Build URL → lastmod map
    const lastmodMap = new Map<string, string | null>();
    for (const e of crawlResult.entries) lastmodMap.set(normaliseUrl(e.url) || e.url, e.lastmod);

    // Build page stats map
    const pageStatsMap = new Map<string, { visits: number; previousVisits: number | null; searchVisits: number | null }>();
    for (const ps of pageStats) pageStatsMap.set(ps.url, ps);

    // Merge crawl + stats
    const allUrls = [...new Set([
      ...crawlResult.entries.map((e) => normaliseUrl(e.url) || e.url),
      ...pageStats.map((p) => p.url),
    ])];

    const pages: PageRow[] = allUrls.map((url) => {
      const meta = crawlResult.pages.find((p) => normaliseUrl(p.url) === url);
      const stats = pageStatsMap.get(url);
      const lastmod = lastmodMap.get(url);
      return {
        url,
        type: classifyUrl(url),
        visits: stats?.visits ?? null,
        previousVisits: stats?.previousVisits ?? null,
        searchVisits: stats?.searchVisits ?? null,
        changePct: stats?.visits != null && stats?.previousVisits != null && stats.previousVisits > 0
          ? Math.round(((stats.visits - stats.previousVisits) / stats.previousVisits) * 1000) / 10
          : null,
        conversions: null,
        topQueries: [],
        updatedAt: lastmod || null,
      };
    }).sort((a, b) => (b.visits ?? 0) - (a.visits ?? 0));

    // Issues
    const issues: SeoIssue[] = [];
    const titleMap = new Map<string, string[]>();
    const descMap = new Map<string, string[]>();

    for (const p of crawlResult.pages) {
      // Skip failed fetches for content-level issues
      const fetchFailed = p.httpStatus === 0;

      // HTTP errors
      if (p.httpStatus >= 400 && p.httpStatus !== 0) {
        issues.push({
          id: `http-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: `HTTP ${p.httpStatus}`,
          description: `Страница вернула статус ${p.httpStatus}`,
          severity: "critical",
          impact: "Страница не индексируется",
          recommendation: "Проверьте URL и настройки сервера",
          status: "new",
        });
        continue; // skip other content checks for error pages
      }

      if (fetchFailed) continue;

      // noindex
      if (p.noindex) {
        issues.push({
          id: `noindex-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Страница закрыта от индексации (noindex)",
          description: `meta robots="noindex"${p.xRobotsTag ? ` + X-Robots-Tag: ${p.xRobotsTag}` : ""}`,
          severity: "high",
          impact: "Страница не попадает в поиск",
          recommendation: "Удалите noindex, если страница должна индексироваться",
          status: "new",
        });
      }

      // Track titles/descriptions for duplicates
      if (p.title) {
        const existing = titleMap.get(p.title) || [];
        existing.push(p.url);
        titleMap.set(p.title, existing);
      }
      if (p.description) {
        const existing = descMap.get(p.description) || [];
        existing.push(p.url);
        descMap.set(p.description, existing);
      }

      // Missing canonical
      if (!p.canonical && !p.noindex) {
        issues.push({
          id: `nocanon-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Отсутствует rel canonical",
          description: "Страница не указывает канонический URL",
          severity: "medium",
          impact: "Риск дублирования в индексе",
          recommendation: "Добавьте rel canonical на предпочтительную версию URL",
          status: "new",
        });
      }

      // Canonical mismatch
      if (p.canonical && normaliseUrl(p.canonical) !== normaliseUrl(p.url)) {
        issues.push({
          id: `canon-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Канонический URL ведёт на другую страницу",
          description: `rel canonical → ${p.canonical}`,
          severity: "medium",
          impact: "Поисковик может не индексировать эту страницу",
          recommendation: "Проверьте правильность канонического URL",
          status: "new",
        });
      }

      // H1 count
      if (p.h1.length > 1) {
        issues.push({
          id: `h1multi-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: `Несколько H1 (${p.h1.length})`,
          description: `Найдено ${p.h1.length} заголовков H1: ${p.h1.slice(0, 3).join(" | ")}`,
          severity: "low",
          impact: "Ухудшает структуру документа для SEO",
          recommendation: "Оставьте один H1 на страницу",
          status: "new",
        });
      }

      // Missing JSON-LD for services and articles
      const pageType = classifyUrl(p.url);
      if ((pageType === "service" || pageType === "article") && !p.hasJsonLd && !p.noindex) {
        issues.push({
          id: `jsonld-${p.url.replace(/[^a-z0-9]/gi, "-").slice(0, 60)}`,
          url: p.url,
          title: "Отсутствует JSON-LD разметка",
          description: pageType === "service" ? "Страница услуги без Schema.org MedicalBusiness" : "Статья без Schema.org Article",
          severity: "medium",
          impact: "Ухудшает представление в поиске (rich snippets)",
          recommendation: `Добавьте JSON-LD разметку типа ${pageType === "service" ? "MedicalBusiness" : "Article"}`,
          status: "new",
        });
      }
    }

    // Duplicate titles
    for (const [title, urls] of titleMap) {
      if (urls.length > 1) {
        issues.push({
          id: `duptitle-${title.slice(0, 30).replace(/[^a-z0-9]/gi, "-")}`,
          url: urls[0],
          title: "Дубликат title",
          description: `Title «${title.slice(0, 80)}» повторяется на ${urls.length} страницах: ${urls.join(", ")}`,
          severity: "medium",
          impact: "Путаница в результатах поиска",
          recommendation: "Сделайте title уникальным для каждой страницы",
          status: "new",
        });
      }
    }

    // Duplicate descriptions
    for (const [desc, urls] of descMap) {
      if (urls.length > 1) {
        issues.push({
          id: `dupdesc-${desc.slice(0, 30).replace(/[^a-z0-9]/gi, "-")}`,
          url: urls[0],
          title: "Дубликат meta description",
          description: `Description повторяется на ${urls.length} страницах: ${urls.join(", ")}`,
          severity: "low",
          impact: "Менее информативные сниппеты",
          recommendation: "Сделайте description уникальным",
          status: "new",
        });
      }
    }

    // Orphans: pages in sitemap but no internal links from crawled pages
    const crawledURLs = new Set(crawlResult.pages.map((p) => normaliseUrl(p.url)));
    const linkedURLs = new Set<string>();
    for (const p of crawlResult.pages) {
      for (const link of p.internalLinks) linkedURLs.add(link);
    }

    const orphans = crawlResult.entries
      .map((e) => normaliseUrl(e.url) || e.url)
      .filter((url) => crawledURLs.has(url) && !linkedURLs.has(url) && url !== base && url !== `${base}/`);

    if (orphans.length > 0) {
      issues.push({
        id: `orphans-${orphans.length}`,
        url: orphans[0],
        title: `${orphans.length} страниц без внутренних ссылок`,
        description: `Страницы есть в sitemap, но на них нет ссылок с других страниц сайта: ${orphans.slice(0, 5).join(", ")}${orphans.length > 5 ? ` и ещё ${orphans.length - 5}` : ""}`,
        severity: "medium",
        impact: "Поисковики могут хуже находить эти страницы",
        recommendation: "Добавьте внутренние ссылки на эти страницы",
        status: "new",
      });
    }

    // Broken links among crawled pages
    const brokenLinks: Array<{ from: string; to: string; status: number }> = [];
    for (const p of crawlResult.pages) {
      for (const link of p.internalLinks) {
        const target = crawlResult.pages.find((cp) => normaliseUrl(cp.url) === link);
        if (target && target.httpStatus >= 400) {
          brokenLinks.push({ from: p.url, to: link, status: target.httpStatus });
        }
      }
    }
    if (brokenLinks.length > 0) {
      const byTarget = new Map<string, typeof brokenLinks>();
      for (const bl of brokenLinks) {
        const arr = byTarget.get(bl.to) || [];
        arr.push(bl);
        byTarget.set(bl.to, arr);
      }
      for (const [target, sources] of byTarget) {
        issues.push({
          id: `brokenlink-${target.replace(/[^a-z0-9]/gi, "-").slice(0, 40)}`,
          url: target,
          title: `Битая ссылка (HTTP ${sources[0].status})`,
          description: `Страница ${sources.length > 1 ? `ведёт с ${sources.length} страниц` : `с ${sources[0].from}`} на битую страницу ${target}`,
          severity: "high",
          impact: "Ухудшает пользовательский опыт и индексацию",
          recommendation: "Обновите ссылки или добавьте редиректы",
          status: "new",
        });
      }
    }

    // Weak internal linking — recommendation, not error
    const weakLinked: PageRow[] = [];
    for (const p of crawlResult.pages) {
      const meta = crawlResult.pages.find((cp) => normaliseUrl(cp.url) === normaliseUrl(p.url));
      if (meta && meta.internalLinks.length <= 1 && !meta.noindex && p.httpStatus === 200) {
        weakLinked.push(pages.find((pr) => pr.url === normaliseUrl(p.url))!);
      }
    }

    // Sort issues
    const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
    issues.sort((a, b) => (severityOrder[a.severity] ?? 99) - (severityOrder[b.severity] ?? 99));

    // Recommendations from SEO
    const recommendations: Recommendation[] = [];
    for (const issue of issues.filter((i) => i.severity === "critical" || i.severity === "high").slice(0, 5)) {
      recommendations.push({
        id: `seo-${issue.id}`,
        kind: "seo",
        title: issue.title,
        reason: issue.description,
        href: issue.url,
        expectedEffect: "Улучшение индексации и ранжирования",
        priority: issue.severity === "critical" ? "high" : "medium",
        status: "new",
      });
    }

    return {
      period: pi,
      sources,
      queries,
      pages,
      issues: issues.slice(0, 50),
      recommendations,
    };
  });
}

export function clearSeoCache(): void {
  invalidateCache("seo:");
}
