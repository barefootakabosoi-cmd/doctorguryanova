import type { BusinessProposal, ProposalId, TenantId } from "../../ai-business-director-core/src/contracts";
import { clusterKeywords, detectCannibalization, mapKeywordsToPages, normalizeKeywords, type KeywordRecord, type PageCandidate } from "./semantic-engine";
import type { SearchPerformanceRecord } from "./research-contracts";

export type SeoOpportunityKind = "high_impression_low_ctr" | "keyword_gap" | "possible_cannibalization";
export interface SeoOpportunity {
  id: string; kind: SeoOpportunityKind; priority: number; title: string; problem: string;
  recommendation: string; evidence: Array<{ source: string; observedAt: string; summary: string }>;
  affectedQueries: string[]; affectedUrls: string[]; confidence: number;
  assumptions: string[]; risks: string[]; requiresHumanReview: boolean;
}
export interface SeoOpportunityInput {
  keywordRecords: KeywordRecord[];
  performanceRecords: SearchPerformanceRecord[];
  pages: PageCandidate[];
  minimumImpressions?: number;
  lowCtrThreshold?: number;
}
function priorityScore(impressions: number, position: number, ctr: number, volume = 0): number {
  const demand = Math.log10(Math.max(1, impressions + volume));
  const visibility = Math.max(0, Math.min(1, (20 - Math.max(1, position)) / 20));
  const ctrGap = Math.max(0, Math.min(1, 0.1 - ctr)) * 10;
  return Number(Math.min(100, demand * 12 + visibility * 25 + ctrGap * 35).toFixed(1));
}
function stableId(kind: SeoOpportunityKind, key: string): string {
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return kind + "-" + (hash >>> 0).toString(16);
}
function normalizeComparable(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("ru-RU").replace(/ё/g, "е").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
export function generateSeoOpportunities(input: SeoOpportunityInput): SeoOpportunity[] {
  const keywords = normalizeKeywords(input.keywordRecords);
  const clusters = clusterKeywords(keywords);
  const matches = mapKeywordsToPages(keywords, input.pages);
  const cannibalization = detectCannibalization(keywords, input.pages);
  const minImpressions = input.minimumImpressions ?? 100;
  const lowCtr = input.lowCtrThreshold ?? 0.02;
  const opportunities: SeoOpportunity[] = [];

  for (const row of input.performanceRecords) {
    if (row.impressions < minImpressions || row.ctr >= lowCtr) continue;
    const demand = keywords.find((item) => item.normalizedQuery === normalizeComparable(row.query));
    opportunities.push({
      id: stableId("high_impression_low_ctr", row.query + row.page),
      kind: "high_impression_low_ctr",
      priority: priorityScore(row.impressions, row.averagePosition, row.ctr, demand?.searchVolume),
      title: "Проверить сниппет и соответствие интенту: " + row.query,
      problem: "Запрос получает показы, но CTR ниже заданного порога. Причина ещё не установлена.",
      recommendation: "Проверить соответствие Title, Description и содержимого страницы поисковому интенту; подготовить вариант изменения для согласования.",
      evidence: [{ source: row.source, observedAt: row.observedAt, summary: row.impressions + " показов, CTR " + (row.ctr * 100).toFixed(2) + "%, средняя позиция " + row.averagePosition.toFixed(1) + "." }],
      affectedQueries: [row.query], affectedUrls: [row.page],
      confidence: row.impressions >= 1000 ? 0.72 : 0.55,
      assumptions: ["Данные относятся к одной стране, периоду и типу поиска.", "Низкий CTR может объясняться SERP-функциями, брендом или сезонностью."],
      risks: ["Изменение сниппета может снизить CTR.", "Позиция и CTR зависят от состава поисковой выдачи."],
      requiresHumanReview: true,
    });
  }

  for (const match of matches.filter((item) => item.recommendation === "create_page")) {
    const keyword = keywords.find((item) => item.id === match.keywordId);
    if (!keyword || keyword.intent === "unknown" || keyword.intent === "navigational") continue;
    const cluster = clusters.find((item) => item.keywords.some((candidate) => candidate.id === keyword.id));
    const volume = keyword.searchVolume ?? 0;
    opportunities.push({
      id: stableId("keyword_gap", keyword.normalizedQuery),
      kind: "keyword_gap",
      priority: priorityScore(0, 20, 0, volume),
      title: "Проверить семантический пробел: " + keyword.query,
      problem: "Для запроса не найдено достаточно релевантной страницы в текущем инвентаре.",
      recommendation: "Оценить создание отдельной посадочной страницы либо расширение существующей; проверить SERP и отсутствие дублирования интента.",
      evidence: [{ source: keyword.source, observedAt: keyword.observedAt, summary: "Частотность источника: " + (volume || "не указана") + "; кластер: " + (cluster?.label ?? "не определён") + "." }],
      affectedQueries: [keyword.query], affectedUrls: [], confidence: 0.45,
      assumptions: ["Инвентарь URL полон и актуален.", "Лексический матчинг не заменяет экспертную проверку интента и SERP."],
      risks: ["Новый URL может создать конкуренцию существующим страницам.", "Частотность разных источников нельзя сравнивать без калибровки."],
      requiresHumanReview: true,
    });
  }

  for (const finding of cannibalization) {
    const keyword = keywords.find((item) => item.id === finding.keywordId);
    opportunities.push({
      id: stableId("possible_cannibalization", finding.keywordId),
      kind: "possible_cannibalization",
      priority: finding.severity === "high" ? 80 : finding.severity === "medium" ? 60 : 35,
      title: "Проверить конкурирующие URL: " + finding.query,
      problem: "Несколько страниц имеют сопоставимую лексическую релевантность одному запросу.",
      recommendation: "Сопоставить реальные запросы и URL из Search Console/Webmaster, сравнить интент, canonical и историю показов; не объединять страницы автоматически.",
      evidence: finding.competingUrls.map((item) => ({ source: "semantic-engine", observedAt: keyword?.observedAt ?? "unknown", summary: item.url + ": heuristic similarity " + item.score + "." })),
      affectedQueries: [finding.query], affectedUrls: finding.competingUrls.map((item) => item.url),
      confidence: 0.35, assumptions: ["Лексическое сходство — только предварительный сигнал."],
      risks: ["Ошибочное объединение страниц может потерять трафик и конверсии."],
      requiresHumanReview: true,
    });
  }
  return opportunities.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
}

/** Explicit targets and scenario assumptions are required; the engine never invents revenue or ranking guarantees. */
export function createSeoBusinessProposal(input: {
  tenantId: TenantId; proposalId: ProposalId; opportunity: SeoOpportunity; createdAt: string;
  successMetrics: Array<{ key: string; baseline?: number; target: number; unit: string }>;
  scenarios: BusinessProposal["scenarios"];
}): BusinessProposal {
  if (!input.successMetrics.length) throw new Error("At least one explicit success metric is required.");
  if (input.successMetrics.some((metric) => !Number.isFinite(metric.target) || !metric.unit.trim())) throw new Error("Success metrics require finite targets and units.");
  if (input.scenarios.some((scenario) => scenario.confidence < 0 || scenario.confidence > 1)) throw new Error("Scenario confidence must be between 0 and 1.");
  return {
    id: input.proposalId, tenantId: input.tenantId, title: input.opportunity.title,
    problem: input.opportunity.problem, evidence: input.opportunity.evidence,
    recommendation: input.opportunity.recommendation, scenarios: input.scenarios,
    requiredCapabilities: ["seo.page.read"], successMetrics: input.successMetrics,
    stopConditions: [
      "Stop if measured organic clicks, qualified leads, or agreed guardrail metrics materially deteriorate.",
      "Stop if a page change would introduce unreviewed medical claims or regulated content.",
      "Reconcile provider and analytics data before claiming a result.",
    ],
    status: "draft", createdAt: input.createdAt,
  };
}
