/**
 * Provider-agnostic SEO semantic engine.
 *
 * This package produces explainable research artifacts only. It does not publish
 * content, change pages, or claim ranking outcomes. Mutations must be converted
 * into BusinessActions and pass the core Permission Engine and owner policies.
 */

export type SearchIntent = "transactional" | "commercial" | "informational" | "navigational" | "mixed" | "unknown";

export interface KeywordRecord {
  id: string;
  query: string;
  source: string;
  observedAt: string;
  searchVolume?: number;
  competition?: number;
  difficulty?: number;
  conversions?: number;
  clicks?: number;
  impressions?: number;
  country?: string;
  language?: string;
}

export interface NormalizedKeyword extends KeywordRecord {
  normalizedQuery: string;
  tokens: string[];
  intent: SearchIntent;
}

export interface SemanticCluster {
  id: string;
  label: string;
  intent: SearchIntent;
  keywords: NormalizedKeyword[];
  totalSearchVolume: number;
  evidenceSources: string[];
}

export interface PageCandidate {
  url: string;
  title?: string;
  h1?: string;
  headings?: string[];
  contentTerms?: string[];
  indexed?: boolean;
}

export interface KeywordPageMatch {
  keywordId: string;
  query: string;
  url: string;
  score: number;
  matchedTerms: string[];
  recommendation: "keep" | "review" | "create_page";
}

export interface CannibalizationFinding {
  keywordId: string;
  query: string;
  competingUrls: Array<{ url: string; score: number }>;
  severity: "low" | "medium" | "high";
}

const STOP_WORDS = new Set([
  "и", "в", "во", "на", "по", "для", "с", "со", "к", "ко", "от", "до", "из", "у",
  "о", "об", "при", "без", "как", "что", "это", "ли", "же", "а", "но", "или",
  "the", "a", "an", "and", "or", "for", "to", "of", "in", "on", "with",
]);

const TRANSACTIONAL = /(записаться|запись|купить|заказать|цена|стоимость|оплатить|book|buy|price|order)/i;
const COMMERCIAL = /(лучший|лучшая|лучшие|сравнение|отзывы|рейтинг|специалист|врач|клиник[а-я]*|услуги|рядом|best|review|compare)/i;
const INFORMATIONAL = /(что такое|как|почему|зачем|симптомы|причины|лечение|советы|инструкция|что делать|how|why|what|guide)/i;
const NAVIGATIONAL = /(официальный сайт|сайт|личный кабинет|телефон|адрес|контакты|official|login|website)/i;

function cleanQuery(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase("ru-RU")
    .replace(/[ё]/g, "е")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenizeQuery(value: string): string[] {
  return [...new Set(cleanQuery(value)
    .split(" ")
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token)))];
}

export function classifySearchIntent(query: string): SearchIntent {
  const normalized = cleanQuery(query);
  const matches = [
    TRANSACTIONAL.test(normalized),
    COMMERCIAL.test(normalized),
    INFORMATIONAL.test(normalized),
    NAVIGATIONAL.test(normalized),
  ].filter(Boolean).length;
  if (matches > 1) return "mixed";
  if (TRANSACTIONAL.test(normalized)) return "transactional";
  if (COMMERCIAL.test(normalized)) return "commercial";
  if (INFORMATIONAL.test(normalized)) return "informational";
  if (NAVIGATIONAL.test(normalized)) return "navigational";
  return "unknown";
}

export function normalizeKeywords(records: KeywordRecord[]): NormalizedKeyword[] {
  const seen = new Map<string, NormalizedKeyword>();
  for (const record of records) {
    const normalizedQuery = cleanQuery(record.query);
    if (!normalizedQuery) continue;
    const existing = seen.get(normalizedQuery);
    if (existing) {
      // Keep one canonical query but preserve the strongest observed demand and
      // source provenance; never sum duplicate provider rows blindly.
      existing.searchVolume = Math.max(existing.searchVolume ?? 0, record.searchVolume ?? 0) || undefined;
      existing.clicks = Math.max(existing.clicks ?? 0, record.clicks ?? 0) || undefined;
      existing.impressions = Math.max(existing.impressions ?? 0, record.impressions ?? 0) || undefined;
      existing.conversions = Math.max(existing.conversions ?? 0, record.conversions ?? 0) || undefined;
      existing.source = [...new Set([...existing.source.split(", "), record.source])].join(", ");
      continue;
    }
    seen.set(normalizedQuery, {
      ...record,
      normalizedQuery,
      tokens: tokenizeQuery(normalizedQuery),
      intent: classifySearchIntent(normalizedQuery),
    });
  }
  return [...seen.values()].sort((a, b) =>
    (b.searchVolume ?? 0) - (a.searchVolume ?? 0) || a.normalizedQuery.localeCompare(b.normalizedQuery, "ru"),
  );
}

export function tokenSimilarity(left: string[], right: string[]): number {
  const a = new Set(left);
  const b = new Set(right);
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

function clusterId(tokens: string[], index: number): string {
  return "sem-" + (tokens.slice().sort().join("-").slice(0, 48) || "empty") + "-" + index;
}

/**
 * Deterministic lexical clustering baseline. The threshold is configurable;
 * production deployments should add language-aware embeddings/reranking while
 * retaining these explainable token-overlap signals.
 */
export function clusterKeywords(
  keywords: NormalizedKeyword[],
  similarityThreshold = 0.34,
): SemanticCluster[] {
  if (!Number.isFinite(similarityThreshold) || similarityThreshold < 0 || similarityThreshold > 1) {
    throw new Error("similarityThreshold must be between 0 and 1.");
  }
  const groups: NormalizedKeyword[][] = [];
  for (const keyword of keywords) {
    let bestIndex = -1;
    let bestScore = 0;
    groups.forEach((group, index) => {
      const compatible = group.some((item) => item.intent === keyword.intent || item.intent === "unknown" || keyword.intent === "unknown");
      if (!compatible) return;
      const score = Math.max(...group.map((item) => tokenSimilarity(item.tokens, keyword.tokens)));
      if (score >= similarityThreshold && score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    });
    if (bestIndex < 0) groups.push([keyword]);
    else groups[bestIndex].push(keyword);
  }
  return groups.map((group, index) => {
    const frequencies = new Map<string, number>();
    group.forEach((item) => item.tokens.forEach((token) => frequencies.set(token, (frequencies.get(token) ?? 0) + 1)));
    const label = [...frequencies.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ru"))
      .slice(0, 4)
      .map(([token]) => token)
      .join(" ");
    const intents = [...new Set(group.map((item) => item.intent))];
    return {
      id: clusterId(group[0].tokens, index + 1),
      label: label || group[0].normalizedQuery,
      intent: intents.length === 1 ? intents[0] : "mixed",
      keywords: group,
      totalSearchVolume: group.reduce((sum, item) => sum + (item.searchVolume ?? 0), 0),
      evidenceSources: [...new Set(group.map((item) => item.source))].sort(),
    };
  }).sort((a, b) => b.totalSearchVolume - a.totalSearchVolume);
}

function pageTerms(page: PageCandidate): string[] {
  return tokenizeQuery([
    page.title ?? "",
    page.h1 ?? "",
    ...(page.headings ?? []),
    ...(page.contentTerms ?? []),
    page.url.replace(/[\/_-]+/g, " "),
  ].join(" "));
}

export function mapKeywordsToPages(
  keywords: NormalizedKeyword[],
  pages: PageCandidate[],
  reviewThreshold = 0.2,
): KeywordPageMatch[] {
  return keywords.map((keyword) => {
    const candidates = pages.map((page) => {
      const terms = pageTerms(page);
      const matchedTerms = keyword.tokens.filter((token) => terms.includes(token));
      const score = tokenSimilarity(keyword.tokens, terms);
      return { page, score, matchedTerms };
    }).sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < reviewThreshold) {
      return {
        keywordId: keyword.id,
        query: keyword.query,
        url: "",
        score: best?.score ?? 0,
        matchedTerms: best?.matchedTerms ?? [],
        recommendation: "create_page" as const,
      };
    }
    return {
      keywordId: keyword.id,
      query: keyword.query,
      url: best.page.url,
      score: Number(best.score.toFixed(4)),
      matchedTerms: best.matchedTerms,
      recommendation: best.score >= 0.45 ? "keep" as const : "review" as const,
    };
  });
}

/** Flags one query mapped strongly to multiple pages; it is a review signal, not proof. */
export function detectCannibalization(
  keywords: NormalizedKeyword[],
  pages: PageCandidate[],
  minimumScore = 0.25,
  minimumGap = 0.08,
): CannibalizationFinding[] {
  const findings: CannibalizationFinding[] = [];
  for (const keyword of keywords) {
    const competingUrls = pages.map((page) => ({
      url: page.url,
      score: Number(tokenSimilarity(keyword.tokens, pageTerms(page)).toFixed(4)),
    })).filter((item) => item.score >= minimumScore)
      .sort((a, b) => b.score - a.score);
    if (competingUrls.length < 2) continue;
    const gap = competingUrls[0].score - competingUrls[1].score;
    if (gap > minimumGap) continue;
    findings.push({
      keywordId: keyword.id,
      query: keyword.query,
      competingUrls: competingUrls.slice(0, 5),
      severity: competingUrls[1].score >= 0.5 ? "high" : competingUrls[1].score >= 0.35 ? "medium" : "low",
    });
  }
  return findings;
}
