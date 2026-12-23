import type { TenantId } from "../../ai-business-director-core/src/contracts";

export interface StrategyCandidate {
  id: string;
  tenantId: TenantId;
  title: string;
  summary: string;
  /** Owner/business-defined potential contribution toward the stated objective. */
  impactScore: number;
  confidence: number;
  estimatedCostMinor: number;
  currency: string;
  durationDays: number;
  effortScore: number;
  riskScore: number;
  requiredCapabilities: string[];
  evidence: Array<{ source: string; observedAt: string; summary: string }>;
  assumptions: string[];
  risks: string[];
}
export interface StrategyObjective {
  key: string;
  description: string;
  /** Relative weights; all must be non-negative and sum to 1. */
  weights: {
    impact: number;
    speed: number;
    cost: number;
    confidence: number;
    risk: number;
    effort: number;
  };
  constraints: {
    maxBudgetMinor?: number;
    currency?: string;
    maxDurationDays?: number;
    minimumConfidence?: number;
    allowedCapabilities?: string[];
  };
}
export interface RankedStrategyOption {
  candidateId: string;
  score: number;
  eligible: boolean;
  disqualifiers: string[];
  scoreBreakdown: {
    impact: number;
    speed: number;
    cost: number;
    confidence: number;
    risk: number;
    effort: number;
  };
  rationale: string[];
}
export interface StrategyDecision {
  tenantId: TenantId;
  objective: StrategyObjective;
  rankedOptions: RankedStrategyOption[];
  recommendedCandidateId?: string;
  decision: "recommend" | "no_viable_option";
  limitations: string[];
}
const clamp = (value: number): number => Math.max(0, Math.min(100, value));
function validateObjective(objective: StrategyObjective): void {
  const values = Object.values(objective.weights);
  if (values.some((value) => !Number.isFinite(value) || value < 0)) throw new Error("Strategy weights must be finite and non-negative.");
  const total = values.reduce((sum, value) => sum + value, 0);
  if (Math.abs(total - 1) > 0.000001) throw new Error("Strategy weights must sum to 1.");
  const c = objective.constraints;
  if (c.maxBudgetMinor !== undefined && (!Number.isSafeInteger(c.maxBudgetMinor) || c.maxBudgetMinor < 0)) throw new Error("Maximum budget must be a non-negative integer in minor currency units.");
  if (c.maxDurationDays !== undefined && (!Number.isInteger(c.maxDurationDays) || c.maxDurationDays <= 0)) throw new Error("Maximum duration must be a positive whole number of days.");
  if (c.minimumConfidence !== undefined && (!Number.isFinite(c.minimumConfidence) || c.minimumConfidence < 0 || c.minimumConfidence > 1)) throw new Error("Minimum confidence must be between 0 and 1.");
}
function validateCandidate(candidate: StrategyCandidate): void {
  for (const [key, value] of Object.entries({
    impactScore: candidate.impactScore, confidence: candidate.confidence,
    estimatedCostMinor: candidate.estimatedCostMinor, durationDays: candidate.durationDays,
    effortScore: candidate.effortScore, riskScore: candidate.riskScore,
  })) if (!Number.isFinite(value)) throw new Error("Candidate " + key + " must be finite.");
  if (candidate.impactScore < 0 || candidate.impactScore > 100 || candidate.effortScore < 0 || candidate.effortScore > 100 || candidate.riskScore < 0 || candidate.riskScore > 100) throw new Error("Candidate scores must be between 0 and 100.");
  if (candidate.confidence < 0 || candidate.confidence > 1) throw new Error("Candidate confidence must be between 0 and 1.");
  if (!Number.isSafeInteger(candidate.estimatedCostMinor) || candidate.estimatedCostMinor < 0) throw new Error("Candidate cost must be a non-negative integer in minor currency units.");
  if (!Number.isInteger(candidate.durationDays) || candidate.durationDays <= 0) throw new Error("Candidate duration must be a positive whole number of days.");
  if (!candidate.id || !candidate.title || !candidate.currency || !/^[A-Z]{3}$/.test(candidate.currency)) throw new Error("Candidate identity, title and ISO currency code are required.");
  if (!candidate.summary.trim()) throw new Error("Candidate summary is required.");
  if (candidate.evidence.some((item) => !item.source.trim() || !item.summary.trim() || !/^\\d{4}-\\d{2}-\\d{2}(T.*Z)?$/.test(item.observedAt) || !Number.isFinite(new Date(item.observedAt).getTime()))) throw new Error("Candidate evidence requires a source, summary and valid observation timestamp.");
}
export function rankStrategicOptions(input: {
  tenantId: TenantId;
  objective: StrategyObjective;
  candidates: StrategyCandidate[];
}): StrategyDecision {
  validateObjective(input.objective);
  const seen = new Set<string>();
  for (const candidate of input.candidates) {
    if (candidate.tenantId !== input.tenantId) throw new Error("Cross-tenant strategy candidate rejected.");
    validateCandidate(candidate);
    if (seen.has(candidate.id)) throw new Error("Duplicate strategy candidate id.");
    seen.add(candidate.id);
  }
  const weights = input.objective.weights;
  const constraints = input.objective.constraints;
  const maximumCandidateCost = Math.max(0, ...input.candidates.map((candidate) => candidate.estimatedCostMinor));
  const rankedOptions = input.candidates.map((candidate): RankedStrategyOption => {
    const disqualifiers: string[] = [];
    if (candidate.evidence.length === 0) disqualifiers.push("No evidence references supplied; validate the opportunity before recommendation.");
    if (candidate.assumptions.length === 0) disqualifiers.push("Explicit assumptions are missing.");
    if (candidate.risks.length === 0) disqualifiers.push("Explicit risks are missing.");
    if (constraints.maxBudgetMinor !== undefined && candidate.estimatedCostMinor > constraints.maxBudgetMinor) disqualifiers.push("Exceeds owner-defined budget limit.");
    if (constraints.currency && candidate.currency !== constraints.currency) disqualifiers.push("Currency does not match the objective budget currency.");
    if (constraints.maxDurationDays !== undefined && candidate.durationDays > constraints.maxDurationDays) disqualifiers.push("Exceeds owner-defined time horizon.");
    if (constraints.minimumConfidence !== undefined && candidate.confidence < constraints.minimumConfidence) disqualifiers.push("Confidence is below the owner's minimum.");
    if (constraints.allowedCapabilities && candidate.requiredCapabilities.some((capability) => !constraints.allowedCapabilities!.includes(capability))) disqualifiers.push("Requires a capability not allowed by the owner.");
    const breakdown = {
      impact: clamp(candidate.impactScore),
      speed: clamp(100 * (1 - Math.min(candidate.durationDays, 365) / 365)),
      cost: constraints.maxBudgetMinor !== undefined
        ? clamp(100 * (1 - candidate.estimatedCostMinor / Math.max(1, constraints.maxBudgetMinor)))
        : maximumCandidateCost === 0 ? 100 : clamp(100 * (1 - candidate.estimatedCostMinor / maximumCandidateCost)),
      confidence: clamp(candidate.confidence * 100),
      risk: clamp(100 - candidate.riskScore),
      effort: clamp(100 - candidate.effortScore),
    };
    const score = Number((
      breakdown.impact * weights.impact + breakdown.speed * weights.speed +
      breakdown.cost * weights.cost + breakdown.confidence * weights.confidence +
      breakdown.risk * weights.risk + breakdown.effort * weights.effort
    ).toFixed(2));
    const rationale = [
      "Weighted score uses the objective weights supplied by the owner; cost is normalized against the owner budget or the candidate set when no budget ceiling is set.",
      "Impact and confidence are estimates supplied with this candidate, not guaranteed outcomes.",
      "Cost, duration, capability and confidence constraints are evaluated as hard eligibility gates.",
    ];
    return { candidateId: candidate.id, score, eligible: disqualifiers.length === 0, disqualifiers, scoreBreakdown: breakdown, rationale };
  }).sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || a.candidateId.localeCompare(b.candidateId));
  const recommended = rankedOptions.find((option) => option.eligible);
  const limitations: string[] = [];
  if (input.candidates.length === 0) limitations.push("No strategy candidates were supplied.");
  if (input.candidates.some((candidate) => candidate.evidence.length === 0)) limitations.push("At least one candidate has no evidence references; validate it before approval.");
  if (input.candidates.some((candidate) => candidate.assumptions.length === 0 || candidate.risks.length === 0)) limitations.push("At least one candidate lacks explicit assumptions or risks.");
  limitations.push("Scores rank supplied options; they are not forecasts of revenue, ranking, demand or success probability.");
  return {
    tenantId: input.tenantId,
    objective: input.objective,
    rankedOptions,
    recommendedCandidateId: recommended?.candidateId,
    decision: recommended ? "recommend" : "no_viable_option",
    limitations,
  };
}
