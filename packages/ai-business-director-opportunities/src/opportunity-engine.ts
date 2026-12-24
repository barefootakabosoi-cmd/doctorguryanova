import type { TenantId } from "../../ai-business-director-core/src/contracts";

export type OpportunityCategory = "growth" | "revenue_leakage" | "cost_reduction" | "retention" | "capacity" | "compliance" | "customer_experience" | "data_quality" | "other";
export type OpportunityStatus = "observed" | "validated" | "proposed" | "dismissed" | "resolved" | "expired";
export interface OpportunityEvidence {
  source: string;
  observedAt: string;
  summary: string;
  reference?: string;
}
export interface BusinessOpportunity {
  id: string;
  tenantId: TenantId;
  category: OpportunityCategory;
  title: string;
  description: string;
  detectedAt: string;
  reviewBy?: string;
  status: OpportunityStatus;
  /** Owner/domain supplied assessments, not model-generated probabilities. */
  assessment: {
    impact: number;
    urgency: number;
    confidence: number;
    effort: number;
    reversibility: "easy" | "moderate" | "difficult" | "unknown";
  };
  affectedMetricKeys: string[];
  evidence: OpportunityEvidence[];
  assumptions: string[];
  risks: string[];
  suggestedNextStep: string;
}
export interface OpportunityPriorityWeights {
  impact: number;
  urgency: number;
  confidence: number;
  effort: number;
}
export interface RankedOpportunity {
  opportunityId: string;
  priorityScore: number;
  eligibleForStrategy: boolean;
  blockers: string[];
  scoreBreakdown: { impact: number; urgency: number; confidence: number; effort: number };
}
function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}(T.*Z)?$/.test(value)) return false;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) && (value.length !== 10 || parsed.toISOString().slice(0, 10) === value);
}
export function validateOpportunity(opportunity: BusinessOpportunity, tenantId: TenantId): BusinessOpportunity {
  if (opportunity.tenantId !== tenantId) throw new Error("Cross-tenant opportunity rejected.");
  if (!opportunity.id.trim() || !opportunity.title.trim() || !opportunity.description.trim() || !opportunity.suggestedNextStep.trim()) throw new Error("Opportunity identity, description and next step are required.");
  if (!validDate(opportunity.detectedAt) || (opportunity.reviewBy && !validDate(opportunity.reviewBy))) throw new Error("Opportunity dates must be valid ISO dates.");
  if (opportunity.reviewBy && opportunity.reviewBy < opportunity.detectedAt) throw new Error("Opportunity review date cannot precede detection.");
  for (const [key, value] of Object.entries(opportunity.assessment)) {
    if (typeof value === "number" && (!Number.isFinite(value) || value < 0 || value > 100)) throw new Error("Opportunity " + key + " must be between 0 and 100.");
  }
  if (opportunity.evidence.some((item) => !item.source.trim() || !item.summary.trim() || !validDate(item.observedAt))) throw new Error("Opportunity evidence requires a source, summary and valid observation date.");
  if (opportunity.affectedMetricKeys.some((key) => !key.trim())) throw new Error("Affected metric keys must be non-empty.");
  return opportunity;
}
export function rankOpportunities(input: {
  tenantId: TenantId;
  opportunities: BusinessOpportunity[];
  weights: OpportunityPriorityWeights;
}): RankedOpportunity[] {
  const values = Object.values(input.weights);
  if (values.some((value) => !Number.isFinite(value) || value < 0) || Math.abs(values.reduce((a, b) => a + b, 0) - 1) > 0.000001) throw new Error("Opportunity priority weights must be non-negative and sum to 1.");
  const seen = new Set<string>();
  return input.opportunities.map((raw) => {
    const opportunity = validateOpportunity(raw, input.tenantId);
    if (seen.has(opportunity.id)) throw new Error("Duplicate opportunity ID.");
    seen.add(opportunity.id);
    const blockers: string[] = [];
    if (!["observed", "validated"].includes(opportunity.status)) blockers.push("Opportunity is not in an actionable discovery state.");
    if (opportunity.evidence.length === 0) blockers.push("No evidence supplied.");
    if (opportunity.assumptions.length === 0) blockers.push("Assumptions are missing.");
    if (opportunity.risks.length === 0) blockers.push("Risks are missing.");
    const breakdown = {
      impact: opportunity.assessment.impact,
      urgency: opportunity.assessment.urgency,
      confidence: opportunity.assessment.confidence,
      effort: 100 - opportunity.assessment.effort,
    };
    const priorityScore = Number((
      breakdown.impact * input.weights.impact + breakdown.urgency * input.weights.urgency +
      breakdown.confidence * input.weights.confidence + breakdown.effort * input.weights.effort
    ).toFixed(2));
    return { opportunityId: opportunity.id, priorityScore, eligibleForStrategy: blockers.length === 0, blockers, scoreBreakdown: breakdown };
  }).sort((a, b) => Number(b.eligibleForStrategy) - Number(a.eligibleForStrategy) || b.priorityScore - a.priorityScore || a.opportunityId.localeCompare(b.opportunityId));
}
