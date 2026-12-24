import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { BusinessCycleInput, BusinessCycleReport } from "./cycle-orchestrator";
import { runBusinessDirectorCycle } from "./cycle-orchestrator";
import {
  persistBusinessCycleResult,
  type PersistBusinessCycleResult,
  type PersistBusinessCycleResultDependencies,
} from "./cycle-history-persistence";

export interface RunAndPersistBusinessDirectorCycleResult {
  report: BusinessCycleReport;
  persistence: PersistBusinessCycleResult;
}

/**
 * Host-facing orchestration entry point: executes the provider-free decision cycle,
 * then atomically persists its draft proposal (if any), audit event and cycle history.
 * Tenant identity is checked before any persistence call; no real actions are dispatched.
 */
export async function runAndPersistBusinessDirectorCycle(
  input: BusinessCycleInput,
  context: TenantContext,
  dependencies: PersistBusinessCycleResultDependencies,
): Promise<RunAndPersistBusinessDirectorCycleResult> {
  if (input.tenantId !== context.tenantId) throw new Error("Cycle runtime tenant does not match the authenticated tenant context.");
  const report = await runBusinessDirectorCycle(input);
  const persistence = await persistBusinessCycleResult(report, context, dependencies);
  return { report, persistence };
}
