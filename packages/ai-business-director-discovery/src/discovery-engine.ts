import type { TenantId } from "../../ai-business-director-core/src/contracts";
import { rankOpportunities, type BusinessOpportunity, type OpportunityPriorityWeights, type RankedOpportunity } from "../../ai-business-director-opportunities/src/opportunity-engine";
import { rankStrategicOptions, type StrategyCandidate, type StrategyObjective, type StrategyDecision } from "../../ai-business-director-strategy/src/strategy-engine";

export type DiscoveryDataClass = "public_business" | "aggregate_business" | "owner_supplied" | "personal_or_patient";
export type GrowthChannelType = "influencers" | "strategic_partners" | "marketplaces" | "pr" | "podcasts" | "communities" | "events" | "referrals" | "affiliate" | "corporate_sales" | "offline" | "other";

export interface BusinessDiscoveryContext {
  /** Deliberately allowlisted business context. Do not pass raw customer, booking or patient records. */
  businessName: string;
  industry: string;
  businessModel?: string;
  offers: string[];
  targetAudiences: string[];
  geographies: string[];
  positioning?: string;
  ownerGoals: string[];
  constraints: string[];
  currency: string;
  /** Public site URLs from the validated Business Profile; fetched only through a server host allowlist. */
  publicWebsiteUrls?: string[];
  economics?: {
    periodStart: string;
    periodEnd: string;
    currency: string;
    monthlyRevenueMinor: number;
    variableCostsMinor: number;
    fixedCostsMinor: number;
    marketingCostsMinor: number;
    newCustomers: number;
    operatingProfitMinor: number;
    operatingMargin: number | null;
    breakEvenRevenueMinor: number | null;
    customerAcquisitionCostMinor: number | null;
    source: "owner_provided";
  };
}

export interface DiscoveryObservation {
  id: string;
  tenantId: TenantId;
  source: string;
  observedAt: string;
  collectedAt: string;
  dataClass: DiscoveryDataClass;
  summary: string;
  reference?: string;
}

export interface DiscoverySourceRequest {
  tenantId: TenantId;
  generatedAt: string;
  context: BusinessDiscoveryContext;
}

export interface BusinessDiscoverySource {
  readonly id: string;
  readonly capabilities: readonly string[];
  /** Sources are read-only. Implementations must return aggregate/public business facts only. */
  collect(request: DiscoverySourceRequest): Promise<DiscoveryObservation[]>;
}

export interface GrowthChannelAssessment {
  id: string;
  tenantId: TenantId;
  type: GrowthChannelType;
  title: string;
  rationale: string;
  targetAudience: string;
  suggestedExperiment: string;
  estimatedCostMinor?: number;
  currency?: string;
  durationDays: number;
  confidence: number;
  evidence: Array<{ source: string; observedAt: string; summary: string }>;
  assumptions: string[];
  risks: string[];
}

export interface BusinessDiscoverySynthesis {
  opportunities: BusinessOpportunity[];
  strategyCandidates: StrategyCandidate[];
  growthChannels: GrowthChannelAssessment[];
  ownerQuestions: string[];
  missingInformation: string[];
}

export interface BusinessInsightSynthesizer {
  /** Provider adapter receives only allowlisted context and sanitized observations. */
  synthesize(input: {
    tenantId: TenantId;
    generatedAt: string;
    context: BusinessDiscoveryContext;
    observations: DiscoveryObservation[];
  }): Promise<BusinessDiscoverySynthesis>;
}

export interface BusinessDiscoveryInput {
  tenantId: TenantId;
  generatedAt: string;
  context: BusinessDiscoveryContext;
  sources: BusinessDiscoverySource[];
  synthesizer: BusinessInsightSynthesizer;
  opportunityWeights: OpportunityPriorityWeights;
  strategyObjective: StrategyObjective;
}

export interface BusinessDiscoveryReport {
  tenantId: TenantId;
  generatedAt: string;
  sourceResults: Array<{ sourceId: string; status: "collected" | "unavailable"; observationCount: number; safeError?: string }>;
  observations: DiscoveryObservation[];
  opportunityRanking: RankedOpportunity[];
  strategyDecision: StrategyDecision;
  growthChannels: GrowthChannelAssessment[];
  ownerQuestions: string[];
  missingInformation: string[];
  limitations: string[];
}

function validTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

function validateContext(context: BusinessDiscoveryContext): void {
  if (!context.businessName.trim() || !context.industry.trim() || !/^[A-Z]{3}$/.test(context.currency)) {
    throw new Error("Discovery requires a business name, industry and ISO currency code.");
  }
  if (context.economics) {
    const e = context.economics;
    if (e.currency !== context.currency || !/^\\d{4}-\\d{2}-\\d{2}$/.test(e.periodStart) ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(e.periodEnd) || e.periodStart > e.periodEnd ||
        ![e.monthlyRevenueMinor, e.variableCostsMinor, e.fixedCostsMinor, e.marketingCostsMinor, e.newCustomers]
          .every(value => Number.isSafeInteger(value) && value >= 0) || e.source !== "owner_provided") {
      throw new Error("Discovery economics are invalid or do not match the business currency.");
    }
  }
  for (const list of [context.offers, context.targetAudiences, context.geographies, context.ownerGoals, context.constraints]) {
    if (list.some((item) => typeof item !== "string" || !item.trim())) throw new Error("Discovery context contains an empty list item.");
  }
}

function validateObservation(observation: DiscoveryObservation, tenantId: TenantId): void {
  if (observation.tenantId !== tenantId) throw new Error("Cross-tenant discovery observation rejected.");
  if (observation.dataClass === "personal_or_patient") throw new Error("Personal or patient data is forbidden in business discovery.");
  if (!observation.id.trim() || !observation.source.trim() || !observation.summary.trim()) throw new Error("Discovery observation identity, source and summary are required.");
  if (!validTimestamp(observation.observedAt) || !validTimestamp(observation.collectedAt)) throw new Error("Discovery observation timestamps must be valid ISO timestamps.");
}

function safeError(): string {
  return "Source collection failed; details were withheld from the discovery report.";
}

function assertEvidenceBacked(
  source: string,
  observedAt: string,
  summary: string,
  observations: DiscoveryObservation[],
): void {
  const match = observations.some((item) => item.source === source && item.observedAt === observedAt && item.summary === summary);
  if (!match) throw new Error("Synthesized insight contains evidence that was not present in the collected observations.");
}

/**
 * Collects tenant-scoped read-only evidence, asks an injected model adapter to
 * synthesize hypotheses, then ranks only evidence-backed opportunities/options.
 * This module never executes actions, spends money, contacts prospects or publishes.
 */
export async function runBusinessDiscovery(input: BusinessDiscoveryInput): Promise<BusinessDiscoveryReport> {
  if (!input.tenantId || !validTimestamp(input.generatedAt)) throw new Error("Discovery tenant and ISO generation timestamp are required.");
  validateContext(input.context);
  if (input.sources.some((source) => !source.id.trim() || source.capabilities.length === 0 || source.capabilities.some((capability) => !capability.endsWith(".read")))) {
    throw new Error("Discovery sources must declare read-only capabilities.");
  }
  const sourceIds = new Set<string>();
  for (const source of input.sources) {
    if (sourceIds.has(source.id)) throw new Error("Duplicate discovery source ID.");
    sourceIds.add(source.id);
  }

  const sourceResults: BusinessDiscoveryReport["sourceResults"] = [];
  const observations: DiscoveryObservation[] = [];
  const collected = await Promise.all(input.sources.map(async (source) => {
    try {
      return { sourceId: source.id, rows: await source.collect({ tenantId: input.tenantId, generatedAt: input.generatedAt, context: input.context }) };
    } catch {
      return { sourceId: source.id, rows: null };
    }
  }));

  for (const result of collected) {
    if (result.rows === null) {
      sourceResults.push({ sourceId: result.sourceId, status: "unavailable", observationCount: 0, safeError: safeError() });
      continue;
    }
    // Validation errors are security failures and must fail closed; only transport/source errors are downgraded.
    result.rows.forEach((row) => validateObservation(row, input.tenantId));
    sourceResults.push({ sourceId: result.sourceId, status: "collected", observationCount: result.rows.length });
    observations.push(...result.rows);
  }

  const observationIds = new Set<string>();
  for (const row of observations) {
    if (observationIds.has(row.id)) throw new Error("Duplicate discovery observation ID.");
    observationIds.add(row.id);
  }

  const synthesis = await input.synthesizer.synthesize({
    tenantId: input.tenantId,
    generatedAt: input.generatedAt,
    context: input.context,
    observations,
  });

  for (const opportunity of synthesis.opportunities) {
    if (opportunity.tenantId !== input.tenantId) throw new Error("Cross-tenant opportunity synthesis rejected.");
    for (const evidence of opportunity.evidence) assertEvidenceBacked(evidence.source, evidence.observedAt, evidence.summary, observations);
  }
  for (const candidate of synthesis.strategyCandidates) {
    if (candidate.tenantId !== input.tenantId) throw new Error("Cross-tenant strategy synthesis rejected.");
    for (const evidence of candidate.evidence) assertEvidenceBacked(evidence.source, evidence.observedAt, evidence.summary, observations);
  }
  for (const channel of synthesis.growthChannels) {
    if (channel.tenantId !== input.tenantId) throw new Error("Cross-tenant growth-channel synthesis rejected.");
    if (!channel.id.trim() || !channel.title.trim() || !channel.rationale.trim() || !channel.targetAudience.trim() || !channel.suggestedExperiment.trim()) {
      throw new Error("Growth-channel identity, rationale, audience and experiment are required.");
    }
    if (!Number.isInteger(channel.durationDays) || channel.durationDays <= 0 || !Number.isFinite(channel.confidence) || channel.confidence < 0 || channel.confidence > 1) {
      throw new Error("Growth-channel duration and confidence are invalid.");
    }
    if (channel.estimatedCostMinor !== undefined && (!Number.isSafeInteger(channel.estimatedCostMinor) || channel.estimatedCostMinor < 0)) {
      throw new Error("Growth-channel estimated cost must be a non-negative integer in minor currency units.");
    }
    if (channel.currency !== undefined && !/^[A-Z]{3}$/.test(channel.currency)) throw new Error("Growth-channel currency must be an ISO 4217 code.");
    if (!channel.evidence.length || !channel.assumptions.length || !channel.risks.length) throw new Error("Growth-channel assessments must include evidence, assumptions and risks.");
    for (const evidence of channel.evidence) assertEvidenceBacked(evidence.source, evidence.observedAt, evidence.summary, observations);
  }

  const opportunityRanking = rankOpportunities({
    tenantId: input.tenantId,
    opportunities: synthesis.opportunities,
    weights: input.opportunityWeights,
  });
  const eligibleOpportunityIds = new Set(opportunityRanking.filter((item) => item.eligibleForStrategy).map((item) => item.opportunityId));
  const eligibleCandidates = synthesis.strategyCandidates.filter((candidate) =>
    synthesis.opportunities.some((opportunity) => eligibleOpportunityIds.has(opportunity.id) &&
      candidate.evidence.some((evidence) => opportunity.evidence.some((sourceEvidence) =>
        sourceEvidence.source === evidence.source && sourceEvidence.observedAt === evidence.observedAt && sourceEvidence.summary === evidence.summary
      ))
    )
  );
  const strategyDecision = rankStrategicOptions({
    tenantId: input.tenantId,
    objective: input.strategyObjective,
    candidates: eligibleCandidates,
  });

  return {
    tenantId: input.tenantId,
    generatedAt: input.generatedAt,
    sourceResults,
    observations,
    opportunityRanking,
    strategyDecision,
    growthChannels: synthesis.growthChannels,
    ownerQuestions: synthesis.ownerQuestions.filter((question) => question.trim()).slice(0, 12),
    missingInformation: synthesis.missingInformation.filter((item) => item.trim()).slice(0, 20),
    limitations: [
      "Discovery findings are hypotheses grounded in the collected observations, not verified business outcomes.",
      "A model-generated confidence score is an estimate, not a statistical probability.",
      "No source adapter means the corresponding market, competitor, partner or channel landscape has not been researched.",
      "No actions are executed: outreach, spending, publication and integration writes remain behind separate owner approvals.",
      ...(observations.length === 0 ? ["No usable business observations were collected; strategy recommendations should not be treated as evidence-backed."] : []),
    ],
  };
}
