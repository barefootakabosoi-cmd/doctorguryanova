import type { TenantId } from "../../ai-business-director-core/src/contracts";
import type { BusinessCycleSimulator } from "./cycle-orchestrator";

/** Deterministic local simulator. No network, credentials, provider SDK or external side effects. */
export class LocalBusinessCycleSimulator implements BusinessCycleSimulator {
  private readonly records = new Map<string, { tenantId: TenantId; workflowId: string; taskId: string }>();
  async simulate(input: { tenantId: TenantId; workflowId: string; taskId: string; taskTitle: string; requiredCapabilities: string[]; estimatedCostMinor: number; currency: string }): Promise<{ simulationReference: string; safeSummary: string }> {
    if (!input.tenantId || !input.workflowId.trim() || !input.taskId.trim() || !input.taskTitle.trim()) throw new Error("Simulation identity is incomplete.");
    if (!Number.isSafeInteger(input.estimatedCostMinor) || input.estimatedCostMinor < 0 || !/^[A-Z]{3}$/.test(input.currency)) throw new Error("Simulation estimate or currency is invalid.");
    const reference = "local-sim:" + this.hash([input.tenantId, input.workflowId, input.taskId].join(":"));
    this.records.set(reference, { tenantId: input.tenantId, workflowId: input.workflowId, taskId: input.taskId });
    return { simulationReference: reference, safeSummary: "[SIMULATION ONLY] " + input.taskTitle + " passed local planning simulation; no external system was changed." };
  }
  async verify(input: { tenantId: TenantId; workflowId: string; taskId: string; simulationReference: string }): Promise<{ verified: boolean; reason?: string }> {
    const row = this.records.get(input.simulationReference);
    const verified = Boolean(row && row.tenantId === input.tenantId && row.workflowId === input.workflowId && row.taskId === input.taskId);
    return { verified, ...(verified ? {} : { reason: "Simulation reference is missing or belongs to a different tenant, workflow or task." }) };
  }
  private hash(value: string): string {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(16);
  }
}
