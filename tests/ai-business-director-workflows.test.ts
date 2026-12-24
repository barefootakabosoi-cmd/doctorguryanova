import { describe, expect, it } from "vitest";
import { planBusinessWorkflow, type WorkflowDefinition, type WorkflowPlanningContext } from "../packages/ai-business-director-workflows/src";

const workflow: WorkflowDefinition = {
  id: "seo-growth", tenantId: "tenant-1", title: "SEO improvement", currency: "RUB", budgetLimitMinor: 50000,
  tasks: [
    { id: "audit", tenantId: "tenant-1", title: "Audit", dependsOn: [], requiredCapabilities: ["seo.read"], estimatedCostMinor: 0, currency: "RUB", requiresOwnerApproval: false, irreversible: false, successCriteria: ["Report generated"], stopConditions: [] },
    { id: "metadata", tenantId: "tenant-1", title: "Draft metadata", dependsOn: ["audit"], requiredCapabilities: ["seo.metadata.draft"], estimatedCostMinor: 10000, currency: "RUB", requiresOwnerApproval: true, irreversible: false, successCriteria: ["Draft reviewed"], stopConditions: ["Medical reviewer rejects"] },
    { id: "publish", tenantId: "tenant-1", title: "Publish metadata", dependsOn: ["metadata"], requiredCapabilities: ["seo.metadata.publish"], estimatedCostMinor: 0, currency: "RUB", requiresOwnerApproval: true, irreversible: true, compensationDescription: "Publication can be reverted only by a new reviewed change.", successCriteria: ["Live metadata verified"], stopConditions: ["Unexpected page content"], },
  ],
};
const context: WorkflowPlanningContext = {
  tenantId: "tenant-1", availableCapabilities: ["seo.read", "seo.metadata.draft", "seo.metadata.publish"],
  ownerApprovedTaskIds: [], budgetAvailableMinor: 40000,
};

describe("business workflow planner", () => {
  it("orders dependencies and stops downstream tasks behind an approval gate", () => {
    const plan = planBusinessWorkflow(workflow, context);
    expect(plan.orderedTasks.map(x => x.taskId)).toEqual(["audit", "metadata", "publish"]);
    expect(plan.orderedTasks[0].state).toBe("ready");
    expect(plan.orderedTasks[1].state).toBe("awaiting_approval");
    expect(plan.orderedTasks[2].state).toBe("blocked");
    expect(plan.executionBoundary).toBe("plan_only_requires_dispatcher");
  });

  it("marks the plan ready only when all gates and budgets are satisfied", () => {
    const plan = planBusinessWorkflow(workflow, { ...context, ownerApprovedTaskIds: ["metadata", "publish"] });
    expect(plan.state).toBe("ready");
    expect(plan.budgetSufficient).toBe(true);
  });

  it("rejects cross-tenant data, unknown dependencies and cycles", () => {
    expect(() => planBusinessWorkflow(workflow, { ...context, tenantId: "tenant-2" })).toThrow(/Cross-tenant/);
    const unknown = { ...workflow, tasks: [{ ...workflow.tasks[0], dependsOn: ["missing"] }] };
    expect(() => planBusinessWorkflow(unknown, context)).toThrow(/unknown task/);
    const cycle = { ...workflow, tasks: [
      { ...workflow.tasks[0], dependsOn: ["metadata"] },
      { ...workflow.tasks[1], dependsOn: ["audit"] },
    ] };
    expect(() => planBusinessWorkflow(cycle, context)).toThrow(/cycle/);
  });

  it("blocks missing capabilities and insufficient budget", () => {
    const plan = planBusinessWorkflow(workflow, { ...context, availableCapabilities: ["seo.read"], budgetAvailableMinor: 100 });
    expect(plan.budgetSufficient).toBe(false);
    expect(plan.orderedTasks[1].state).toBe("blocked");
    expect(plan.warnings.some(x => x.includes("budget"))).toBe(true);
  });

  it("requires approval and explicit compensation boundaries for irreversible actions", () => {
    const bad = { ...workflow, tasks: [{ ...workflow.tasks[2], requiresOwnerApproval: false }] };
    expect(() => planBusinessWorkflow(bad, context)).toThrow(/Irreversible tasks/);
    const noCompensation = { ...workflow, tasks: [{ ...workflow.tasks[2], compensationDescription: undefined }] };
    expect(() => planBusinessWorkflow(noCompensation, context)).toThrow(/compensation/);
  });
});
