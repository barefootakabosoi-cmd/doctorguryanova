import type { BusinessProposal, CurrencyCode, ProposalId, TenantId } from "../../ai-business-director-core/src/contracts";
import { rankOpportunities, type BusinessOpportunity, type OpportunityPriorityWeights } from "../../ai-business-director-opportunities/src/opportunity-engine";
import { rankStrategicOptions, type StrategyCandidate, type StrategyObjective } from "../../ai-business-director-strategy/src/strategy-engine";
import { planBusinessWorkflow, type WorkflowDefinition, type WorkflowPlanningContext, type WorkflowPlan } from "../../ai-business-director-workflows/src/workflow-planner";
import { evaluateForecasts, type ForecastRecord, type ForecastObservation, type ForecastLearningReport } from "../../ai-business-director-learning/src/forecast-learning";
import { LocalBusinessCycleSimulator } from "./local-simulator";

export interface StrategyBinding { opportunityId: string; candidate: StrategyCandidate; workflow: WorkflowDefinition; successMetrics: BusinessProposal["successMetrics"]; stopConditions: string[]; }
export interface SimulationTaskResult {
  taskId: string;
  state: "simulated" | "blocked" | "verification_failed";
  simulationReference?: string;
  safeSummary: string;
  verified: boolean;
}
export interface BusinessCycleSimulator {
  simulate(input: { tenantId: TenantId; workflowId: string; taskId: string; taskTitle: string; requiredCapabilities: string[]; estimatedCostMinor: number; currency: string }): Promise<{ simulationReference: string; safeSummary: string }>;
  verify(input: { tenantId: TenantId; workflowId: string; taskId: string; simulationReference: string }): Promise<{ verified: boolean; reason?: string }>;
}
export interface BusinessCycleInput {
  tenantId: TenantId;
  generatedAt: string;
  objective: StrategyObjective;
  opportunityWeights: OpportunityPriorityWeights;
  opportunities: BusinessOpportunity[];
  strategyBindings: StrategyBinding[];
  planningContext: Omit<WorkflowPlanningContext, "tenantId">;
  forecasts?: ForecastRecord[];
  observations?: ForecastObservation[];
}
export interface BusinessCycleReport {
  tenantId: TenantId;
  generatedAt: string;
  state: "no_opportunities" | "no_viable_strategy" | "awaiting_owner_approval" | "blocked" | "simulated" | "simulation_verification_failed";
  opportunityRanking: ReturnType<typeof rankOpportunities>;
  strategyDecision: ReturnType<typeof rankStrategicOptions> | null;
  selectedCandidateId?: string;
  proposalDraft?: BusinessProposal;
  workflowPlan?: WorkflowPlan;
  simulation: SimulationTaskResult[];
  forecastLearning?: ForecastLearningReport;
  auditTrail: Array<{ event: string; entityId: string; summary: string; occurredAt: string }>;
  executionBoundary: "simulation_only_real_actions_require_central_dispatcher";
  limitations: string[];
}
function stableProposalId(tenantId: TenantId, candidateId: string, generatedAt: string): ProposalId {
  const value = tenantId + ":" + candidateId + ":" + generatedAt;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return ("cycle-proposal-" + (hash >>> 0).toString(16)) as ProposalId;
}
function validTimestamp(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
}

/** Full tenant-scoped decision pipeline. It cannot perform real-world side effects. */
export async function runBusinessDirectorCycle(input: BusinessCycleInput): Promise<BusinessCycleReport> {
  const simulator = new LocalBusinessCycleSimulator();
  if (!input.tenantId || !validTimestamp(input.generatedAt)) throw new Error("Cycle tenant and ISO generation timestamp are required.");
  const opportunityRanking = rankOpportunities({ tenantId: input.tenantId, opportunities: input.opportunities, weights: input.opportunityWeights });
  const eligibleIds = new Set(opportunityRanking.filter(x => x.eligibleForStrategy).map(x => x.opportunityId));
  for (const binding of input.strategyBindings) {
    if (binding.candidate.tenantId !== input.tenantId || binding.workflow.tenantId !== input.tenantId) throw new Error("Cross-tenant strategy binding or workflow rejected.");
    if (!input.opportunities.some(x => x.id === binding.opportunityId)) throw new Error("Strategy binding references an unknown opportunity.");
    if (!binding.candidate.evidence.length || !binding.candidate.assumptions.length || !binding.candidate.risks.length) throw new Error("Strategy binding must contain evidence, assumptions and risks.");
    if (!binding.successMetrics.length || binding.successMetrics.some(metric => !metric.key.trim() || !metric.unit.trim() || !Number.isFinite(metric.target) || (metric.baseline !== undefined && !Number.isFinite(metric.baseline)))) throw new Error("A strategy proposal requires explicit, valid owner-defined success metrics.");
    if (!binding.stopConditions.length || binding.stopConditions.some(condition => !condition.trim())) throw new Error("A strategy proposal requires explicit stop conditions.");
    if (binding.workflow.currency !== binding.candidate.currency) throw new Error("Strategy candidate and workflow currencies must match.");
    const workflowCapabilities = new Set(binding.workflow.tasks.flatMap(task => task.requiredCapabilities));
    const missingWorkflowCapabilities = binding.candidate.requiredCapabilities.filter(capability => !workflowCapabilities.has(capability));
    if (missingWorkflowCapabilities.length) throw new Error("Workflow does not represent all strategy capabilities: " + missingWorkflowCapabilities.join(", "));
  }
  const bindings = input.strategyBindings.filter(x => eligibleIds.has(x.opportunityId));
  const strategyDecision = rankStrategicOptions({ tenantId: input.tenantId, objective: input.objective, candidates: bindings.map(x => x.candidate) });
  const auditTrail: BusinessCycleReport["auditTrail"] = [{
    event: "cycle.started", entityId: String(input.tenantId),
    summary: "Decision cycle started; external provider calls are not permitted.",
    occurredAt: input.generatedAt,
  }];
  const base = {
    tenantId: input.tenantId, generatedAt: input.generatedAt, opportunityRanking, strategyDecision,
    simulation: [] as SimulationTaskResult[], auditTrail,
    executionBoundary: "simulation_only_real_actions_require_central_dispatcher" as const,
    limitations: [
      "Simulation results are not real provider executions or business outcomes.",
      "Strategy scores rank owner-supplied estimates; they are not probabilities of success.",
      "Forecast evaluation is descriptive and cannot guarantee future performance.",
    ],
  };
  if (!opportunityRanking.length) {
    auditTrail.push({ event: "cycle.completed", entityId: String(input.tenantId), summary: "No opportunities were supplied.", occurredAt: input.generatedAt });
    return { ...base, state: "no_opportunities" };
  }
  if (strategyDecision.decision !== "recommend" || !strategyDecision.recommendedCandidateId) {
    auditTrail.push({ event: "strategy.no_viable_option", entityId: String(input.tenantId), summary: "No candidate passed the evidence and owner-constraint gates.", occurredAt: input.generatedAt });
    return { ...base, state: "no_viable_strategy" };
  }
  const selected = bindings.find(x => x.candidate.id === strategyDecision.recommendedCandidateId);
  if (!selected) throw new Error("Recommended strategy binding could not be resolved.");
  const sourceOpportunity = input.opportunities.find(opportunity => opportunity.id === selected.opportunityId);
  if (!sourceOpportunity) throw new Error("Selected strategy source opportunity could not be resolved.");
  const proposalDraft: BusinessProposal = {
    id: stableProposalId(input.tenantId, selected.candidate.id, input.generatedAt),
    tenantId: input.tenantId,
    title: selected.candidate.title,
    problem: sourceOpportunity.description,
    evidence: sourceOpportunity.evidence.map(item => ({ source: item.source, observedAt: item.observedAt, summary: item.summary })),
    recommendation: selected.candidate.summary,
    scenarios: [{
      name: "Owner-reviewed recommendation",
      description: selected.candidate.summary,
      estimatedCost: { amountMinor: selected.candidate.estimatedCostMinor, currency: selected.candidate.currency as CurrencyCode },
      durationDays: selected.candidate.durationDays,
      confidence: selected.candidate.confidence,
      assumptions: [...selected.candidate.assumptions],
      risks: [...selected.candidate.risks],
    }],
    requiredCapabilities: [...selected.candidate.requiredCapabilities],
    successMetrics: selected.successMetrics.map(metric => ({ ...metric })),
    stopConditions: [...selected.stopConditions],
    status: "draft",
    createdAt: input.generatedAt,
  };
  const workflowPlan = planBusinessWorkflow(selected.workflow, { tenantId: input.tenantId, ...input.planningContext });
  auditTrail.push({ event: "strategy.selected", entityId: selected.candidate.id, summary: "Selected strategy using owner-defined weights, constraints and evidence.", occurredAt: input.generatedAt });
  auditTrail.push({ event: "proposal.drafted", entityId: proposalDraft.id, summary: "Created a draft proposal with owner-defined success metrics and stop conditions; no approval was granted.", occurredAt: input.generatedAt });
  auditTrail.push({ event: "workflow.planned", entityId: selected.workflow.id, summary: "Workflow dependencies, capabilities, approvals and budget were evaluated; no task was executed.", occurredAt: input.generatedAt });

  const simulation: SimulationTaskResult[] = [];
  for (const planned of workflowPlan.orderedTasks) {
    const task = selected.workflow.tasks.find(x => x.id === planned.taskId);
    if (!task) throw new Error("Planned workflow task could not be resolved.");
    if (planned.state !== "ready" || !workflowPlan.budgetSufficient) {
      simulation.push({ taskId: task.id, state: "blocked", verified: false, safeSummary: planned.blockers.join(" ") || "Workflow budget is insufficient; simulation was not run." });
      auditTrail.push({ event: "simulation.blocked", entityId: task.id, summary: "Task was not simulated because a prerequisite, capability, approval or budget gate is unsatisfied.", occurredAt: input.generatedAt });
      continue;
    }
    const result = await simulator.simulate({
      tenantId: input.tenantId, workflowId: selected.workflow.id, taskId: task.id, taskTitle: task.title,
      requiredCapabilities: [...task.requiredCapabilities], estimatedCostMinor: task.estimatedCostMinor ?? 0, currency: selected.workflow.currency,
    });
    if (!result.simulationReference.trim() || !result.safeSummary.trim()) throw new Error("Simulator must return a reference and safe summary.");
    const verification = await simulator.verify({ tenantId: input.tenantId, workflowId: selected.workflow.id, taskId: task.id, simulationReference: result.simulationReference });
    simulation.push({
      taskId: task.id, state: verification.verified ? "simulated" : "verification_failed",
      simulationReference: result.simulationReference,
      safeSummary: verification.verified ? result.safeSummary : (verification.reason ?? "Simulation verification failed."),
      verified: verification.verified,
    });
    auditTrail.push({
      event: verification.verified ? "simulation.verified" : "simulation.verification_failed",
      entityId: task.id,
      summary: verification.verified ? "Local simulation completed and its reference was verified." : "Local simulation could not be verified.",
      occurredAt: input.generatedAt,
    });
  }
  let forecastLearning: ForecastLearningReport | undefined;
  if (input.forecasts || input.observations) {
    forecastLearning = evaluateForecasts(input.tenantId, input.forecasts ?? [], input.observations ?? [], input.generatedAt);
    auditTrail.push({ event: "learning.forecasts_evaluated", entityId: String(input.tenantId), summary: "Historical forecast accuracy was evaluated against supplied tenant-scoped observations.", occurredAt: input.generatedAt });
  }
  const failed = simulation.some(x => x.state === "verification_failed");
  const ready = simulation.some(x => x.state === "simulated");
  const pending = workflowPlan.orderedTasks.some(x => x.state === "awaiting_approval");
  const blocked = workflowPlan.orderedTasks.some(x => x.state === "blocked") || !workflowPlan.budgetSufficient;
  const state = failed ? "simulation_verification_failed" : blocked ? "blocked" : pending ? "awaiting_owner_approval" : ready ? "simulated" : "blocked";
  auditTrail.push({ event: "cycle.completed", entityId: selected.workflow.id, summary: "Decision cycle completed in simulation mode; real actions remain behind the central dispatcher.", occurredAt: input.generatedAt });
  return { ...base, state, selectedCandidateId: selected.candidate.id, proposalDraft, workflowPlan, simulation, ...(forecastLearning ? { forecastLearning } : {}) };
}
