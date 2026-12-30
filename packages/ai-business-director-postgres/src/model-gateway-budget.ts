import { createHash, randomUUID } from "node:crypto";
import type { CurrencyCode, ActionId, IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";
import type { TenantContext, TenantUnitOfWork, TenantRepositories } from "../../ai-business-director-core/src/ports";
import type { ModelBudget } from "../../ai-business-director-model-gateway/src/gateway";
import type { SqlConnection } from "./sql";

function resourceMatches(pattern: string, resourceId: string): boolean {
  if (pattern === "*") return true;
  if (!pattern.endsWith("*")) return pattern === resourceId;
  return resourceId.startsWith(pattern.slice(0, -1));
}

type PostgresTenantBudgetUnitOfWork = TenantUnitOfWork & {
  runWithConnection<T>(
    context: TenantContext,
    callback: (repositories: TenantRepositories, connection: SqlConnection) => Promise<T>,
  ): Promise<T>;
};

/**
 * Durable ModelGateway budget bridge backed by the existing owner policy,
 * business_actions, budget_reservations and budget_ledger tables.
 *
 * A standing owner-approved policy is mandatory: approvalMode must be
 * "never", the exact budget/integration/capability must match, and maxAmount
 * must cover the reservation. No in-memory reservation map is used.
 */
export class PostgresModelGatewayBudget implements ModelBudget {
  constructor(
    private readonly context: TenantContext,
    private readonly unitOfWork: PostgresTenantBudgetUnitOfWork,
    private readonly configuration: {
      integrationId: IntegrationId;
      budgetId: string;
      policyId: string;
      capability: string;
      currency: string;
      monthlyLimitMinor?: number;
      dailyLimitMinor?: number;
      timezone?: string;
    },
  ) {
    if (context.actor.type !== "owner" ||
        !/^[A-Z]{3}$/.test(configuration.currency) ||
        !configuration.integrationId ||
        !configuration.budgetId ||
        !configuration.policyId ||
        !configuration.capability ||
        (configuration.monthlyLimitMinor !== undefined && (!Number.isSafeInteger(configuration.monthlyLimitMinor) || configuration.monthlyLimitMinor <= 0)) ||
        (configuration.dailyLimitMinor !== undefined && (!Number.isSafeInteger(configuration.dailyLimitMinor) || configuration.dailyLimitMinor <= 0))) {
      throw new Error("invalid_model_gateway_budget_configuration");
    }
  }

  async reserve(tenantId: string, amountMinor: number, currency: string, idempotencyKey: string): Promise<boolean> {
    if (tenantId !== this.context.tenantId ||
        !Number.isSafeInteger(amountMinor) || amountMinor <= 0 ||
        currency !== this.configuration.currency ||
        !idempotencyKey || idempotencyKey.length > 200) return false;

    return this.unitOfWork.runWithConnection(this.context, async (repositories, connection) => {
      // Serialize retries for the same provider operation before inspecting
      // or creating its durable business action.
      await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
        this.context.tenantId + ":" + idempotencyKey,
      ]);

      const policies = await repositories.policies.listActive(
        this.context, this.configuration.integrationId, this.configuration.capability,
      );
      const policy = policies.find((candidate) =>
        candidate.id === this.configuration.policyId &&
        candidate.tenantId === this.context.tenantId &&
        candidate.integrationId === this.configuration.integrationId &&
        candidate.capability === this.configuration.capability &&
        resourceMatches(candidate.resourcePattern, "model-gateway") &&
        candidate.budgetId === this.configuration.budgetId &&
        candidate.approvalMode === "never" &&
        candidate.maxAmount?.currency === currency &&
        candidate.maxAmount.amountMinor >= amountMinor &&
        candidate.budgetLimit?.currency === currency,
      );
      // "never" is the owner's explicit standing approval for model calls
      // inside this integration's hard per-action and cumulative budget caps.
      if (!policy) return false;

      // Serialize requests sharing this provider budget and enforce both
      // monthly and rolling-24-hour caps before calling the provider.
      if (this.configuration.monthlyLimitMinor !== undefined && this.configuration.dailyLimitMinor !== undefined) {
        const timezone = this.configuration.timezone || "UTC";
        await connection.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
          this.context.tenantId + ":model-budget:" + this.configuration.budgetId,
        ]);
        await connection.query("SELECT id FROM budgets WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
          [tenantId, this.configuration.budgetId]);
        const settled = await connection.query<{monthly_minor:string|number;daily_minor:string|number}>(
          "SELECT COALESCE(SUM(amount_minor) FILTER (WHERE entry_type='settle' AND created_at >= (date_trunc('month', now() AT TIME ZONE $3) AT TIME ZONE $3)),0) AS monthly_minor, " +
          "COALESCE(SUM(amount_minor) FILTER (WHERE entry_type='settle' AND created_at >= now()-interval '24 hours'),0) AS daily_minor " +
          "FROM budget_ledger WHERE tenant_id=$1 AND budget_id=$2",
          [tenantId, this.configuration.budgetId, timezone],
        );
        const reserved = await connection.query<{monthly_minor:string|number;daily_minor:string|number}>(
          "SELECT COALESCE(SUM(amount_minor) FILTER (WHERE created_at >= (date_trunc('month', now() AT TIME ZONE $3) AT TIME ZONE $3)),0) AS monthly_minor, " +
          "COALESCE(SUM(amount_minor) FILTER (WHERE created_at >= now()-interval '24 hours'),0) AS daily_minor " +
          "FROM budget_reservations WHERE tenant_id=$1 AND budget_id=$2 AND status='reserved'",
          [tenantId, this.configuration.budgetId, timezone],
        );
        const monthlyCommitted = Number(settled.rows[0]?.monthly_minor ?? 0) + Number(reserved.rows[0]?.monthly_minor ?? 0);
        const dailyCommitted = Number(settled.rows[0]?.daily_minor ?? 0) + Number(reserved.rows[0]?.daily_minor ?? 0);
        if (!Number.isSafeInteger(monthlyCommitted) || !Number.isSafeInteger(dailyCommitted) ||
            monthlyCommitted + amountMinor > this.configuration.monthlyLimitMinor ||
            dailyCommitted + amountMinor > this.configuration.dailyLimitMinor) return false;
      }

      const fingerprint = createHash("sha256").update(JSON.stringify({
        tenantId, integrationId: this.configuration.integrationId,
        policyId: policy.id, budgetId: this.configuration.budgetId,
        capability: this.configuration.capability, operation: "model.generate",
        amountMinor, currency, idempotencyKey,
      })).digest("hex");

      const prior = await connection.query<{
        id: string; action_fingerprint: string; estimated_amount_minor: string | number | null;
        currency: string | null; integration_id: string; capability: string;
      }>(
        `SELECT id, action_fingerprint, estimated_amount_minor, currency, integration_id, capability
         FROM business_actions
         WHERE tenant_id = $1 AND idempotency_key = $2
         FOR UPDATE`,
        [tenantId, idempotencyKey],
      );
      let actionId: ActionId;
      if (prior.rows[0]) {
        const row = prior.rows[0];
        if (row.action_fingerprint !== fingerprint ||
            Number(row.estimated_amount_minor) !== amountMinor ||
            row.currency !== currency ||
            row.integration_id !== this.configuration.integrationId ||
            row.capability !== this.configuration.capability) return false;
        actionId = row.id as ActionId;
      } else {
        actionId = randomUUID() as ActionId;
        await repositories.actions.create(this.context, {
          id: actionId,
          tenantId: this.context.tenantId,
          integrationId: this.configuration.integrationId,
          capability: this.configuration.capability,
          resourceId: "model-gateway",
          operation: "model.generate",
          parameters: { purpose: "business_discovery" },
          estimatedCost: { amountMinor, currency: currency as CurrencyCode },
          idempotencyKey,
          fingerprint,
          requestedBy: "ai",
          createdAt: this.context.now,
        });
      }

      const result = await repositories.budgets.reserve(this.context, {
        policyId: policy.id,
        budgetId: this.configuration.budgetId,
        actionId,
        actionFingerprint: fingerprint,
        idempotencyKey,
        amountMinor,
        currency,
      });
      return result.outcome === "reserved" || result.outcome === "already_reserved";
    });
  }

  async settle(tenantId: string, idempotencyKey: string, actualAmountMinor: number): Promise<void> {
    await this.withReservation(tenantId, idempotencyKey, async (connection, repositories, reservationId) => {
      await repositories.budgets.settle(this.context, reservationId, actualAmountMinor);
      // The repository owns the financial ledger write; no plaintext or
      // provider payload is stored by this adapter.
      void connection;
    });
  }

  async release(tenantId: string, idempotencyKey: string): Promise<void> {
    await this.withReservation(tenantId, idempotencyKey, async (_connection, repositories, reservationId) => {
      await repositories.budgets.release(this.context, reservationId, "Model Gateway reservation released before provider execution.");
    });
  }

  private async withReservation(
    tenantId: string,
    idempotencyKey: string,
    callback: (connection: SqlConnection, repositories: TenantRepositories, reservationId: string) => Promise<void>,
  ): Promise<void> {
    if (tenantId !== this.context.tenantId || !idempotencyKey) {
      throw new Error("model_gateway_budget_tenant_or_idempotency_mismatch");
    }
    await this.unitOfWork.runWithConnection(this.context, async (repositories, connection) => {
      const result = await connection.query<{ id: string; status: string }>(
        `SELECT id, status FROM budget_reservations
         WHERE tenant_id = $1 AND idempotency_key = $2
         LIMIT 1 FOR UPDATE`,
        [tenantId, idempotencyKey],
      );
      const reservation = result.rows[0];
      if (!reservation) throw new Error("model_gateway_budget_reservation_not_found");
      await callback(connection, repositories, reservation.id);
    });
  }
}
