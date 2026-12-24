import type { BusinessProposal, ProposalId, TenantId, ProposalScenario } from "../../ai-business-director-core/src/contracts";
import { createSeoBusinessProposal, generateSeoOpportunities, type SeoOpportunity } from "./opportunity-engine";
import { clusterKeywords, normalizeKeywords } from "./semantic-engine";
import type { SeoResearchSnapshot } from "./research-contracts";

export interface SeoResearchCycleReport {
  tenantId: TenantId;
  property: string;
  generatedAt: string;
  coverage: {
    keywordRecords: number;
    uniqueKeywords: number;
    semanticClusters: number;
    performanceRecords: number;
    indexedPages: number;
    availableSources: number;
    partialSources: number;
    unavailableSources: number;
    completeness: "insufficient" | "partial" | "usable";
    limitations: string[];
  };
  clusters: Array<{
    id: string;
    label: string;
    intent: string;
    keywordCount: number;
    totalSearchVolume: number;
    evidenceSources: string[];
  }>;
  opportunities: SeoOpportunity[];
  nextSteps: string[];
}
export function buildSeoResearchCycleReport(snapshot: SeoResearchSnapshot): SeoResearchCycleReport {
  const normalized = normalizeKeywords(snapshot.keywordRecords);
  const clusters = clusterKeywords(normalized);
  const opportunities = generateSeoOpportunities({
    keywordRecords: snapshot.keywordRecords,
    performanceRecords: snapshot.performanceRecords,
    pages: snapshot.pages,
  });
  const availableSources = snapshot.sourceStatus.filter((s) => s.status === "success").length;
  const partialSources = snapshot.sourceStatus.filter((s) => s.status === "partial").length;
  const unavailableSources = snapshot.sourceStatus.filter((s) => s.status === "unavailable").length;
  const limitations: string[] = [];
  if (snapshot.keywordRecords.length === 0) limitations.push("No valid keyword data was collected.");
  if (snapshot.performanceRecords.length === 0) limitations.push("No search performance data was collected.");
  if (snapshot.pages.length === 0) limitations.push("No valid page inventory was collected.");
  if (partialSources > 0) limitations.push("Some providers returned incomplete or invalid records.");
  if (unavailableSources > 0) limitations.push("Some providers are unavailable; absence of evidence is not evidence of absence.");
  if (snapshot.keywordRecords.length > 0 && snapshot.performanceRecords.length === 0) {
    limitations.push("CTR and page-performance opportunities cannot be assessed without search performance data.");
  }
  const completeness = snapshot.keywordRecords.length > 0 && snapshot.performanceRecords.length > 0 &&
    snapshot.pages.length > 0 && snapshot.sourceStatus.length > 0 && unavailableSources === 0
    ? (partialSources > 0 ? "partial" : "usable")
    : "insufficient";
  const nextSteps: string[] = [];
  if (unavailableSources > 0) nextSteps.push("Reconnect or repair unavailable data sources before treating this report as complete.");
  if (snapshot.performanceRecords.length === 0) nextSteps.push("Connect a search-performance provider to assess impressions, CTR and page/query relationships.");
  if (snapshot.pages.length === 0) nextSteps.push("Run or connect a tenant-scoped site inventory crawl.");
  if (opportunities.length > 0) nextSteps.push("Review the highest-priority opportunities and validate them against current SERPs and business goals.");
  if (opportunities.some((o) => o.kind === "possible_cannibalization")) nextSteps.push("Verify possible cannibalization in provider-level query/page data before changing canonical or consolidating URLs.");
  if (opportunities.some((o) => o.kind === "keyword_gap")) nextSteps.push("Validate keyword gaps against actual search results and existing content before creating pages.");
  if (nextSteps.length === 0) nextSteps.push("Collect a longer comparable period and monitor agreed business outcomes.");
  return {
    tenantId: snapshot.tenantId,
    property: snapshot.property,
    generatedAt: snapshot.collectedAt,
    coverage: {
      keywordRecords: snapshot.keywordRecords.length,
      uniqueKeywords: normalized.length,
      semanticClusters: clusters.length,
      performanceRecords: snapshot.performanceRecords.length,
      indexedPages: snapshot.pages.length,
      availableSources,
      partialSources,
      unavailableSources,
      completeness,
      limitations,
    },
    clusters: clusters.map((cluster) => ({
      id: cluster.id, label: cluster.label, intent: cluster.intent,
      keywordCount: cluster.keywords.length, totalSearchVolume: cluster.totalSearchVolume,
      evidenceSources: cluster.evidenceSources,
    })),
    opportunities,
    nextSteps,
  };
}

export interface SeoProposalScenarioInput {
  name: string;
  description: string;
  estimatedCost?: ProposalScenario["estimatedCost"];
  durationDays?: number;
  confidence: number;
  assumptions: string[];
  risks: string[];
}
export function createSeoOpportunityProposal(input: {
  tenantId: TenantId;
  proposalId: ProposalId;
  opportunity: SeoOpportunity;
  createdAt: string;
  successMetrics: Array<{ key: string; baseline?: number; target: number; unit: string }>;
  scenarios: SeoProposalScenarioInput[];
}): BusinessProposal {
  if (input.scenarios.length === 0) throw new Error("At least one owner-reviewed scenario is required.");
  for (const scenario of input.scenarios) {
    if (!scenario.name.trim() || !scenario.description.trim()) throw new Error("Every scenario requires a name and description.");
    if (!Number.isFinite(scenario.confidence) || scenario.confidence < 0 || scenario.confidence > 1) {
      throw new Error("Scenario confidence must be between 0 and 1.");
    }
    if (scenario.durationDays !== undefined && (!Number.isInteger(scenario.durationDays) || scenario.durationDays <= 0)) {
      throw new Error("Scenario duration must be a positive whole number of days.");
    }
    if (scenario.estimatedCost && (!Number.isSafeInteger(scenario.estimatedCost.amountMinor) || scenario.estimatedCost.amountMinor < 0)) {
      throw new Error("Scenario cost must use non-negative integer minor currency units.");
    }
    if (!scenario.assumptions.length || !scenario.risks.length) {
      throw new Error("Every scenario must disclose assumptions and risks.");
    }
  }
  return createSeoBusinessProposal({
    tenantId: input.tenantId,
    proposalId: input.proposalId,
    opportunity: input.opportunity,
    createdAt: input.createdAt,
    successMetrics: input.successMetrics,
    scenarios: input.scenarios.map((scenario) => ({
      name: scenario.name,
      description: scenario.description,
      estimatedCost: scenario.estimatedCost,
      durationDays: scenario.durationDays,
      confidence: scenario.confidence,
      assumptions: [...scenario.assumptions],
      risks: [...scenario.risks],
    })),
  });
}
