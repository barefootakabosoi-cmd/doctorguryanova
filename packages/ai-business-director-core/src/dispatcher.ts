import type {
  ActionExecution,
  AuditEvent,
  BusinessAction,
  ExecutionId,
  PermissionPolicy,
} from "./contracts";
import { evaluateActionPermission } from "./permissions";
import {
  AdapterExecutionError,
  type AdapterExecutionRequest,
  type IntegrationAdapter,
  type TenantContext,
  type TenantUnitOfWork,
} from "./ports";

export interface ActionDispatcherDependencies {
  unitOfWork: TenantUnitOfWork;
  adapterForProvider(provider: string): IntegrationAdapter | undefined;
  createExecutionId(): ExecutionId;
  createAuditEventId(): string;
  now(): string;
}

export type DispatchResult =
  | { outcome: "denied"; reason: string }
  | { outcome: "approval_required"; reason: string; policyId: string }
  | { outcome: "already_processed"; execution: ActionExecution }
  | {
      outcome: "succeeded";
      execution: ActionExecution;
      budget: "not_applicable" | "settled" | "released" | "held_for_reconciliation";
      safeSummary: string;
    }
  | {
      outcome: "verification_failed";
      execution: ActionExecution;
      reason: string;
      budget: "not_applicable" | "held_for_reconciliation";
    }
  | {
      outcome: "failed";
      execution: ActionExecution;
      safeCode: string;
      budget: "not_applicable" | "released" | "held_for_reconciliation";
    };

interface PreparedDispatch {
  action: BusinessAction;
  policy: PermissionPolicy;
  adapter: IntegrationAdapter;
  execution: ActionExecution;
  reservationId?: string;
}

function safeSummary(value: string): string {
  return value
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\b(access_token|refresh_token|client_secret|api[_-]?key|password)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 500);
}

function auditEvent(
  ctx: TenantContext,
  dependencies: ActionDispatcherDependencies,
  entityId: string,
  eventType: string,
  summary: string,
): AuditEvent {
  return {
    id: dependencies.createAuditEventId(),
    tenantId: ctx.tenantId,
    actorType: ctx.actor.type,
    actorId: ctx.actor.id,
    eventType,
    entityType: "business_action",
    entityId,
    occurredAt: dependencies.now(),
    safeSummary: safeSummary(summary),
    correlationId: ctx.correlationId,
  };
}

/**
 * Executes one persisted action with a fresh policy check immediately before
 * the provider call. The UoW must use a trusted tenant context and a DB
 * transaction; budget reserve must be atomic with its ledger entry.
 *
 * The dispatcher never retries. Unknown provider outcomes keep reservations
 * held for reconciliation because the remote side effect may already exist.
 */
export async function dispatchBusinessAction(
  actionId: string,
  context: TenantContext,
  dependencies: ActionDispatcherDependencies,
): Promise<DispatchResult> {
  const firstRead = await dependencies.unitOfWork.run(context, async (repositories) => {
    if (!(await repositories.executionControl.isExecutionEnabled(context))) {
      return { error: "Tenant execution kill switch is active." } as const;
    }
    const action = await repositories.actions.get(context, actionId);
    if (!action || action.tenantId !== context.tenantId) return { error: "Action not found in this tenant." } as const;
    const integration = await repositories.integrations.get(context, action.integrationId);
    if (!integration || integration.tenantId !== context.tenantId) return { error: "Integration not found in this tenant." } as const;
    if (integration.status !== "connected") return { error: "Integration is not connected and verified." } as const;
    const capability = integration.capabilities.find((item) => item.key === action.capability);
    if (!capability || !capability.supportsIdempotency || !capability.supportsVerification) {
      return { error: "Capability must explicitly support idempotency and post-execution verification." } as const;
    }
    return { action, integration, capability } as const;
  });

  if ("error" in firstRead && firstRead.error) return { outcome: "denied", reason: firstRead.error };

  const adapter = dependencies.adapterForProvider(firstRead.integration.provider);
  if (!adapter || !adapter.capabilities.includes(firstRead.action.capability)) {
    return { outcome: "denied", reason: "No registered adapter grants the requested capability." };
  }

  const health = await adapter.healthCheck(context.tenantId, firstRead.action.integrationId);
  if (health !== "healthy") {
    return { outcome: "denied", reason: "Integration health check did not return healthy." };
  }

  const prepared = await dependencies.unitOfWork.run(context, async (repositories) => {
    const now = dependencies.now();
    const ctx = { ...context, now };
    if (!(await repositories.executionControl.isExecutionEnabled(ctx))) {
      return { outcome: "denied", reason: "Tenant execution kill switch is active." } as const;
    }
    const action = await repositories.actions.get(ctx, actionId);
    if (!action || action.tenantId !== ctx.tenantId || action.fingerprint !== firstRead.action.fingerprint) {
      return { outcome: "denied", reason: "Action changed or is outside this tenant." } as const;
    }

    const priorExecutions = await repositories.executions.getByAction(ctx, action.id);
    if (priorExecutions.length > 0) {
      return { outcome: "already_processed", execution: priorExecutions[priorExecutions.length - 1] } as const;
    }

    const integration = await repositories.integrations.get(ctx, action.integrationId);
    if (!integration || integration.status !== "connected" || integration.provider !== firstRead.integration.provider) {
      return { outcome: "denied", reason: "Integration changed or is no longer connected." } as const;
    }

    const policies = await repositories.policies.listActive(ctx, action.integrationId, action.capability);
    const approved = await repositories.approvals.isApprovedForAction(ctx, action);
    const decision = evaluateActionPermission(action, policies, {
      tenantId: ctx.tenantId,
      now,
      ...(approved ? {
        approvedActionId: action.id,
        approvedActionFingerprint: action.fingerprint,
      } : {}),
    });

    if (decision.outcome === "deny") {
      await repositories.audit.append(ctx, auditEvent(ctx, dependencies, action.id, "action.denied", decision.reason));
      return { outcome: "denied", reason: decision.reason } as const;
    }
    if (decision.outcome === "approval_required") {
      await repositories.audit.append(ctx, auditEvent(ctx, dependencies, action.id, "action.approval_required", decision.reason));
      return { outcome: "approval_required", reason: decision.reason, policyId: decision.policyId } as const;
    }

    const policy = policies.find((candidate) => candidate.id === decision.policyId);
    if (!policy) return { outcome: "denied", reason: "Authorized policy could not be resolved." } as const;
    const capability = integration.capabilities.find((item) => item.key === action.capability);
    if (!capability || !capability.supportsIdempotency || !capability.supportsVerification) {
      return { outcome: "denied", reason: "Capability safety guarantees changed before execution." } as const;
    }
    if (capability.requiresApproval && !approved) {
      await repositories.audit.append(ctx, auditEvent(ctx, dependencies, action.id, "action.approval_required", "Provider capability requires owner approval."));
      return { outcome: "approval_required", reason: "Provider capability requires explicit owner approval.", policyId: policy.id } as const;
    }
    if (policy.budgetLimit && !policy.budgetId) {
      return { outcome: "denied", reason: "Financial policy is not bound to a concrete budget." } as const;
    }
    if (capability.mode === "financial" && (!action.estimatedCost || !policy.budgetId || !policy.budgetLimit)) {
      return { outcome: "denied", reason: "Financial capabilities require a cost estimate and an explicit tenant budget with a hard limit." } as const;
    }

    let reservationId: string | undefined;
    if (action.estimatedCost && action.estimatedCost.amountMinor > 0 && policy.budgetId) {
      const reservation = await repositories.budgets.reserve(ctx, {
        policyId: policy.id,
        budgetId: policy.budgetId,
        actionId: action.id,
        actionFingerprint: action.fingerprint,
        idempotencyKey: action.idempotencyKey,
        amountMinor: action.estimatedCost.amountMinor,
        currency: action.estimatedCost.currency,
      });
      if (reservation.outcome === "denied") {
        return { outcome: "denied", reason: "Budget reservation denied: " + reservation.reason } as const;
      }
      if (reservation.outcome === "already_reserved") {
        return { outcome: "denied", reason: "An idempotent reservation already exists; reconcile its prior execution before retrying." } as const;
      }
      reservationId = reservation.reservationId;
    }

    const transitioned = await repositories.actions.transition(
      ctx,
      action.id,
      ["proposed", "authorized", "queued"],
      "running",
    );
    if (!transitioned) {
      if (reservationId) await repositories.budgets.release(ctx, reservationId, "action_state_conflict");
      return { outcome: "denied", reason: "Action is not in an executable state." } as const;
    }

    const execution: ActionExecution = {
      id: dependencies.createExecutionId(),
      tenantId: ctx.tenantId,
      actionId: action.id,
      status: "running",
      attempt: 1,
      startedAt: now,
    };
    await repositories.executions.create(ctx, execution);
    await repositories.audit.append(ctx, auditEvent(ctx, dependencies, action.id, "action.execution_started", "Action passed policy checks; provider execution started."));
    return { outcome: "prepared", prepared: { action, policy, adapter, execution, reservationId } satisfies PreparedDispatch } as const;
  });

  if (prepared.outcome !== "prepared") return prepared;

  const ready = prepared.prepared;

  // The kill switch may be activated after the authorization transaction commits.
  // Recheck immediately before the external side effect; if stopped, cancel and
  // release the reservation atomically because no provider call has been made.
  const executionStillEnabled = await dependencies.unitOfWork.run(context, async (repositories) => {
    if (await repositories.executionControl.isExecutionEnabled(context)) return true;

    if (ready.reservationId) {
      await repositories.budgets.release(context, ready.reservationId, "kill_switch_activated_before_provider_call");
    }
    await repositories.executions.transition(
      context,
      ready.execution.id,
      ["running"],
      "cancelled",
      { ...ready.execution, status: "cancelled", finishedAt: dependencies.now(), errorCode: "tenant_execution_kill_switch" },
    );
    await repositories.actions.transition(context, ready.action.id, ["running"], "cancelled");
    await repositories.audit.append(
      context,
      auditEvent(context, dependencies, ready.action.id, "action.cancelled", "Tenant kill switch activated before provider call; reservation released."),
    );
    return false;
  });

  if (!executionStillEnabled) {
    return { outcome: "denied", reason: "Tenant execution kill switch activated before provider call." };
  }

  const request: AdapterExecutionRequest = {
    tenantId: context.tenantId,
    action: ready.action,
    idempotencyKey: ready.action.idempotencyKey,
  };

  try {
    const providerResult = await ready.adapter.execute(request);
    const verification = await ready.adapter.verify(request, providerResult);

    if (!verification.verified) {
      const execution: ActionExecution = {
        ...ready.execution,
        status: "verification_failed",
        finishedAt: dependencies.now(),
        providerRequestId: providerResult.providerRequestId,
        resultReference: providerResult.resultReference,
        errorCode: "provider_verification_failed",
      };
      await dependencies.unitOfWork.run(context, async (repositories) => {
        await repositories.executions.transition(context, execution.id, ["running"], "verification_failed", execution);
        await repositories.actions.transition(context, ready.action.id, ["running"], "failed");
        await repositories.audit.append(context, auditEvent(context, dependencies, ready.action.id, "action.verification_failed", verification.reason ?? "Provider result could not be verified; budget reservation retained."));
      });
      return {
        outcome: "verification_failed",
        execution,
        reason: verification.reason ?? "Provider result could not be verified.",
        budget: ready.reservationId ? "held_for_reconciliation" : "not_applicable",
      };
    }

    const actualCost = providerResult.actualCost;
    const actualCostExceedsReservation = Boolean(
      ready.action.estimatedCost &&
      actualCost &&
      (actualCost.currency !== ready.action.estimatedCost.currency ||
        actualCost.amountMinor > ready.action.estimatedCost.amountMinor),
    );
    if (actualCost && (!Number.isSafeInteger(actualCost.amountMinor) || actualCost.amountMinor < 0)) {
      throw new AdapterExecutionError("Provider returned invalid actual cost.", "invalid_actual_cost", "unknown");
    }

    if (actualCostExceedsReservation) {
      const execution: ActionExecution = {
        ...ready.execution,
        status: "verification_failed",
        finishedAt: dependencies.now(),
        providerRequestId: providerResult.providerRequestId,
        resultReference: providerResult.resultReference,
        errorCode: "actual_cost_exceeds_reservation",
      };
      await dependencies.unitOfWork.run(context, async (repositories) => {
        await repositories.executions.transition(context, execution.id, ["running"], "verification_failed", execution);
        await repositories.actions.transition(context, ready.action.id, ["running"], "failed");
        await repositories.audit.append(context, auditEvent(context, dependencies, ready.action.id, "action.cost_exceeds_reservation", "Provider-reported cost exceeded the approved reservation; escalation required."));
      });
      return {
        outcome: "verification_failed",
        execution,
        reason: "Provider-reported cost exceeded the approved reservation.",
        budget: ready.reservationId ? "held_for_reconciliation" : "not_applicable",
      };
    }

    if (ready.reservationId && actualCost) {
      await dependencies.unitOfWork.run(context, (repositories) =>
        actualCost.amountMinor === 0
          ? repositories.budgets.release(context, ready.reservationId!, "verified_zero_cost")
          : repositories.budgets.settle(context, ready.reservationId!, actualCost.amountMinor),
      );
    }

    const execution: ActionExecution = {
      ...ready.execution,
      status: "succeeded",
      finishedAt: dependencies.now(),
      providerRequestId: providerResult.providerRequestId,
      resultReference: providerResult.resultReference,
    };
    await dependencies.unitOfWork.run(context, async (repositories) => {
      await repositories.executions.transition(context, execution.id, ["running"], "succeeded", execution);
      await repositories.actions.transition(context, ready.action.id, ["running"], "succeeded");
      await repositories.audit.append(context, auditEvent(context, dependencies, ready.action.id, "action.execution_succeeded", safeSummary(providerResult.safeSummary)));
    });
    return {
      outcome: "succeeded",
      execution,
      budget: !ready.reservationId ? "not_applicable" : actualCost ? (actualCost.amountMinor === 0 ? "released" : "settled") : "held_for_reconciliation",
      safeSummary: safeSummary(providerResult.safeSummary),
    };
  } catch (error) {
    const knownError = error instanceof AdapterExecutionError ? error : undefined;
    if (ready.reservationId && knownError?.sideEffect === "not_applied") {
      await dependencies.unitOfWork.run(context, (repositories) =>
        repositories.budgets.release(context, ready.reservationId!, knownError.safeCode),
      );
    }

    const safeCode = knownError?.safeCode ?? "provider_outcome_unknown";
    const execution: ActionExecution = {
      ...ready.execution,
      status: "failed",
      finishedAt: dependencies.now(),
      errorCode: safeCode,
    };
    await dependencies.unitOfWork.run(context, async (repositories) => {
      await repositories.executions.transition(context, execution.id, ["running"], "failed", execution);
      await repositories.actions.transition(context, ready.action.id, ["running"], "failed");
      await repositories.audit.append(context, auditEvent(context, dependencies, ready.action.id, "action.execution_failed", knownError?.sideEffect === "not_applied"
        ? "Provider confirmed no side effect; reservation released."
        : "Provider outcome is uncertain; reservation retained for reconciliation."));
    });
    return {
      outcome: "failed",
      execution,
      safeCode,
      budget: !ready.reservationId ? "not_applicable" : knownError?.sideEffect === "not_applied" ? "released" : "held_for_reconciliation",
    };
  }
}
