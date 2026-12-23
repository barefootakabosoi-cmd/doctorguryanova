/**
 * Multi-step business workflow planning.
 * Produces a validated execution plan only; it never schedules workers or
 * performs actions. Each resulting action must still pass the central
 * Permission Engine and Action Dispatcher at execution time.
 */
export interface WorkflowTask {
  id: string;
  tenantId: string;
  title: string;
  dependsOn: string[];
  requiredCapabilities: string[];
  estimatedCostMinor?: number;
  currency?: string;
  requiresOwnerApproval: boolean;
  irreversible: boolean;
  compensationDescription?: string;
  successCriteria: string[];
  stopConditions: string[];
}

export interface WorkflowDefinition {
  id: string;
  tenantId: string;
  title: string;
  currency: string;
  tasks: WorkflowTask[];
  budgetLimitMinor?: number;
}

export interface WorkflowPlanningContext {
  tenantId: string;
  availableCapabilities: string[];
  ownerApprovedTaskIds: string[];
  budgetAvailableMinor: number;
}

export type PlannedTaskState = "ready" | "awaiting_approval" | "blocked";

export interface PlannedWorkflowTask {
  taskId: string;
  state: PlannedTaskState;
  blockers: string[];
  topologicalIndex: number;
  estimatedCostMinor: number;
  irreversibleWarning?: string;
}

export interface WorkflowPlan {
  workflowId: string;
  tenantId: string;
  state: "ready" | "partially_blocked" | "blocked";
  orderedTasks: PlannedWorkflowTask[];
  totalEstimatedCostMinor: number;
  budgetAvailableMinor: number;
  budgetSufficient: boolean;
  warnings: string[];
  executionBoundary: "plan_only_requires_dispatcher";
}

function assertMoney(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(label + " must be a non-negative safe integer.");
}

function topologicalSort(tasks: WorkflowTask[]): WorkflowTask[] {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const output: WorkflowTask[] = [];
  const visit = (id: string) => {
    if (visiting.has(id)) throw new Error("Workflow dependency cycle detected.");
    if (visited.has(id)) return;
    const task = byId.get(id);
    if (!task) throw new Error("Workflow dependency references an unknown task: " + id);
    visiting.add(id);
    for (const dependency of task.dependsOn) visit(dependency);
    visiting.delete(id);
    visited.add(id);
    output.push(task);
  };
  for (const task of tasks) visit(task.id);
  return output;
}

export function planBusinessWorkflow(
  workflow: WorkflowDefinition,
  context: WorkflowPlanningContext,
): WorkflowPlan {
  if (!workflow.id.trim() || !workflow.title.trim() || !/^[A-Z]{3}$/.test(workflow.currency)) throw new Error("Workflow identity and currency are required.");
  if (workflow.tenantId !== context.tenantId) throw new Error("Cross-tenant workflow rejected.");
  assertMoney(context.budgetAvailableMinor, "Available budget");
  if (workflow.budgetLimitMinor !== undefined) assertMoney(workflow.budgetLimitMinor, "Workflow budget limit");

  const ids = new Set<string>();
  for (const task of workflow.tasks) {
    if (task.tenantId !== workflow.tenantId) throw new Error("Cross-tenant workflow task rejected.");
    if (!task.id.trim() || !task.title.trim() || ids.has(task.id)) throw new Error("Workflow task IDs must be unique and non-empty.");
    ids.add(task.id);
    if (task.dependsOn.includes(task.id) || new Set(task.dependsOn).size !== task.dependsOn.length) throw new Error("Workflow task dependencies must be unique and cannot include the task itself.");
    if (task.successCriteria.length === 0 || task.successCriteria.some(x => !x.trim())) throw new Error("Every workflow task requires explicit success criteria.");
    if (task.stopConditions.some(x => !x.trim())) throw new Error("Workflow stop conditions cannot be empty strings.");
    if (task.estimatedCostMinor !== undefined) {
      assertMoney(task.estimatedCostMinor, "Task estimate");
      if (task.currency !== workflow.currency) throw new Error("Task currency must match workflow currency.");
    } else if (task.currency !== undefined) {
      throw new Error("Task currency cannot be set without an estimated cost.");
    }
    if (task.irreversible && !task.requiresOwnerApproval) throw new Error("Irreversible tasks must require explicit owner approval.");
    if (task.irreversible && !task.compensationDescription?.trim()) {
      // Irreversible actions cannot be compensated; require a clear statement of that fact.
      throw new Error("Irreversible tasks require an explicit compensation or non-compensability statement.");
    }
  }

  for (const task of workflow.tasks) {
    for (const dependency of task.dependsOn) {
      if (!ids.has(dependency)) throw new Error("Workflow dependency references an unknown task: " + dependency);
    }
  }

  const sorted = topologicalSort(workflow.tasks);
  const taskStates = new Map<string, PlannedTaskState>();
  const planned = sorted.map((task, index): PlannedWorkflowTask => {
    const blockers: string[] = [];
    if (task.dependsOn.some(id => taskStates.get(id) !== "ready")) blockers.push("One or more prerequisite tasks are not ready.");
    const missing = task.requiredCapabilities.filter(capability => !context.availableCapabilities.includes(capability));
    if (missing.length) blockers.push("Missing capabilities: " + missing.join(", "));
    const approvalMissing = task.requiresOwnerApproval && !context.ownerApprovedTaskIds.includes(task.id);
    if (approvalMissing) blockers.push("Explicit owner approval is required.");
    const state: PlannedTaskState = blockers.some(x => x.startsWith("Missing capabilities") || x.startsWith("One or more"))
      ? "blocked" : approvalMissing ? "awaiting_approval" : "ready";
    taskStates.set(task.id, state);
    return {
      taskId: task.id,
      state,
      blockers,
      topologicalIndex: index,
      estimatedCostMinor: task.estimatedCostMinor ?? 0,
      ...(task.irreversible ? { irreversibleWarning: task.compensationDescription } : {}),
    };
  });

  const totalEstimatedCostMinor = planned.reduce((sum, task) => sum + task.estimatedCostMinor, 0);
  const effectiveLimit = Math.min(context.budgetAvailableMinor, workflow.budgetLimitMinor ?? context.budgetAvailableMinor);
  const budgetSufficient = totalEstimatedCostMinor <= effectiveLimit;
  const warnings: string[] = [];
  if (!budgetSufficient) warnings.push("Total workflow estimate exceeds the available or workflow-specific budget.");
  if (workflow.tasks.some(task => task.irreversible)) warnings.push("Workflow contains irreversible operations; each requires explicit owner approval and a documented compensation limitation.");
  if (planned.some(task => task.state !== "ready")) warnings.push("One or more tasks are blocked or awaiting owner approval.");
  const anyBlocked = planned.some(task => task.state === "blocked") || !budgetSufficient;
  const anyPending = planned.some(task => task.state === "awaiting_approval");
  return {
    workflowId: workflow.id,
    tenantId: workflow.tenantId,
    state: anyBlocked ? (planned.some(task => task.state === "ready") ? "partially_blocked" : "blocked")
      : anyPending ? "partially_blocked" : "ready",
    orderedTasks: planned,
    totalEstimatedCostMinor,
    budgetAvailableMinor: effectiveLimit,
    budgetSufficient,
    warnings,
    executionBoundary: "plan_only_requires_dispatcher",
  };
}
