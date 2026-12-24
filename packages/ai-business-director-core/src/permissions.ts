import type {
  BusinessAction,
  Money,
  PermissionDecision,
  PermissionPolicy,
} from "./contracts";

export interface PermissionEvaluationContext {
  tenantId: string;
  now: string;
  /** Amount already consumed under this policy's current budget window. */
  budgetSpent?: Money;
  /** Independently verified approval must bind both ID and canonical payload fingerprint. */
  approvedActionId?: string;
  approvedActionFingerprint?: string;
}

function sameMoneyUnit(a: Money, b: Money): boolean {
  return a.currency === b.currency;
}

function isValidMoney(value: Money): boolean {
  return Number.isSafeInteger(value.amountMinor) && value.amountMinor >= 0 && value.currency.length === 3;
}

function resourceMatches(pattern: string, resourceId: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.endsWith("*")) return pattern === resourceId;
  return resourceId.startsWith(pattern.slice(0, -1));
}

/**
 * Pure, deterministic, deny-by-default policy evaluation.
 * Call immediately before execution, never only when a proposal is created.
 */
export function evaluateActionPermission(
  action: BusinessAction,
  policies: PermissionPolicy[],
  context: PermissionEvaluationContext,
): PermissionDecision {
  if (action.tenantId !== context.tenantId) {
    return { outcome: "deny", reason: "Tenant boundary mismatch." };
  }

  if (!action.idempotencyKey.trim()) {
    return { outcome: "deny", reason: "Missing idempotency key." };
  }

  if (!action.fingerprint.trim()) {
    return { outcome: "deny", reason: "Missing immutable action fingerprint." };
  }

  const hasExactApproval =
    context.approvedActionId === action.id &&
    context.approvedActionFingerprint === action.fingerprint;

  const now = Date.parse(context.now);
  if (!Number.isFinite(now)) {
    return { outcome: "deny", reason: "Invalid evaluation timestamp." };
  }

  const policy = policies.find((candidate) =>
    candidate.tenantId === action.tenantId &&
    candidate.integrationId === action.integrationId &&
    candidate.capability === action.capability &&
    candidate.enabled &&
    !candidate.revokedAt &&
    Date.parse(candidate.validFrom) <= now &&
    (!candidate.validUntil || Date.parse(candidate.validUntil) > now) &&
    resourceMatches(candidate.resourcePattern, action.resourceId)
  );

  if (!policy) {
    return { outcome: "deny", reason: "No active policy grants this capability for the requested resource." };
  }

  for (const limit of [policy.maxAmount, policy.approvalThreshold, policy.budgetLimit]) {
    if (limit && !isValidMoney(limit)) {
      return { outcome: "deny", reason: "Policy contains an invalid monetary limit." };
    }
  }

  if (action.estimatedCost) {
    if (!isValidMoney(action.estimatedCost)) {
      return { outcome: "deny", reason: "Invalid estimated cost." };
    }
    if (policy.maxAmount) {
      if (!sameMoneyUnit(action.estimatedCost, policy.maxAmount)) {
        return { outcome: "deny", reason: "Currency mismatch against policy limit." };
      }
      if (action.estimatedCost.amountMinor > policy.maxAmount.amountMinor) {
        return { outcome: "deny", reason: "Action exceeds the per-action limit." };
      }
    }
    if (policy.budgetLimit) {
      if (!sameMoneyUnit(action.estimatedCost, policy.budgetLimit)) {
        return { outcome: "deny", reason: "Currency mismatch against budget." };
      }
      const spent = context.budgetSpent ?? { amountMinor: 0, currency: policy.budgetLimit.currency };
      if (!isValidMoney(spent) || !sameMoneyUnit(spent, policy.budgetLimit)) {
        return { outcome: "deny", reason: "Invalid or mismatched budget usage." };
      }
      const projectedSpend = spent.amountMinor + action.estimatedCost.amountMinor;
      if (!Number.isSafeInteger(projectedSpend)) {
        return { outcome: "deny", reason: "Projected budget usage exceeds the safe integer range." };
      }
      if (projectedSpend > policy.budgetLimit.amountMinor) {
        return { outcome: "deny", reason: "Action exceeds the remaining authorized budget." };
      }
    }
  } else if (policy.maxAmount || policy.budgetLimit) {
    return { outcome: "deny", reason: "Cost estimate is required by this financial policy." };
  }

  if (policy.approvalMode === "always" && !hasExactApproval) {
    return { outcome: "approval_required", reason: "This action requires explicit owner approval.", policyId: policy.id };
  }

  if (policy.approvalMode === "above_limit") {
    if (!policy.approvalThreshold || !action.estimatedCost) {
      return { outcome: "deny", reason: "Approval threshold and action cost estimate are required by this policy." };
    }
    if (!sameMoneyUnit(action.estimatedCost, policy.approvalThreshold)) {
      return { outcome: "deny", reason: "Currency mismatch against approval threshold." };
    }
    if (action.estimatedCost.amountMinor > policy.approvalThreshold.amountMinor && !hasExactApproval) {
      return { outcome: "approval_required", reason: "This action requires approval because it exceeds the policy threshold.", policyId: policy.id };
    }
  }

  return { outcome: "allow", reason: "An active tenant policy grants this action within its limits.", policyId: policy.id };
}
