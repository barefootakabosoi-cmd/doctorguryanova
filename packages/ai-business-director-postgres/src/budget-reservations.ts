import type {
  BudgetReservationRepository,
  BudgetReservationRequest,
  BudgetReservationResult,
  TenantContext,
} from "../../ai-business-director-core/src/ports";
import type { SqlConnection } from "./sql";

interface ActionLockRow {
  idempotency_key: string;
  action_fingerprint: string;
  estimated_amount_minor: string | number | null;
  currency: string | null;
}

interface BudgetLockRow {
  budget_limit_minor: string | number;
  spent_minor: string | number;
  budget_currency: string;
  budget_status: "active" | "paused" | "closed";
  period_start: Date | string;
  period_end: Date | string;
  policy_budget_limit_minor: string | number | null;
  policy_currency: string | null;
  policy_enabled: boolean;
  policy_revoked_at: Date | string | null;
  policy_valid_from: Date | string;
  policy_valid_until: Date | string | null;
  action_idempotency_key: string;
  action_estimated_amount_minor: string | number | null;
  action_currency: string | null;
}

interface ReservationRow {
  id: string;
  budget_id: string;
  policy_id: string;
  action_id: string;
  amount_minor: string | number;
  currency: string;
  status: string;
}

interface LockedReservationRow extends ReservationRow {
  tenant_id: string;
  idempotency_key: string;
}

function integer(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new Error("PostgreSQL returned an unsafe financial integer.");
  }
  return parsed;
}

function idempotencyToken(key: string, event: string): string {
  return `budget:${key}:${event}`;
}

/**
 * Must be instantiated with a connection already inside
 * PostgresTenantUnitOfWork. Every method relies on transaction-local RLS.
 */
export class PostgresBudgetReservationRepository implements BudgetReservationRepository {
  constructor(private readonly connection: SqlConnection) {}

  async reserve(
    context: TenantContext,
    request: BudgetReservationRequest,
  ): Promise<BudgetReservationResult> {
    if (!Number.isSafeInteger(request.amountMinor) || request.amountMinor <= 0) {
      return { outcome: "denied", reason: "budget_exceeded" };
    }
    if (!request.idempotencyKey.trim()) {
      return { outcome: "denied", reason: "idempotency_conflict" };
    }

    // Serialize attempts for the same persisted action before locking its
    // budget. This also makes repeated idempotency keys deterministic when a
    // caller accidentally supplies a different budget on a later attempt.
    const actionLock = await this.connection.query<ActionLockRow>(
      `SELECT idempotency_key, action_fingerprint, estimated_amount_minor, currency
       FROM business_actions
       WHERE tenant_id = $1 AND id = $2
       FOR UPDATE`,
      [context.tenantId, request.actionId],
    );
    const persistedAction = actionLock.rows[0];
    if (
      !persistedAction ||
      persistedAction.idempotency_key !== request.idempotencyKey ||
      persistedAction.action_fingerprint !== request.actionFingerprint ||
      persistedAction.estimated_amount_minor === null ||
      integer(persistedAction.estimated_amount_minor) !== request.amountMinor
    ) {
      return { outcome: "denied", reason: "idempotency_conflict" };
    }
    if (persistedAction.currency !== request.currency) {
      return { outcome: "denied", reason: "currency_mismatch" };
    }

    // Lock the budget before checking active reservations. Concurrent callers
    // for different actions sharing this budget serialize here and cannot both
    // spend the same remaining headroom.
    const locked = await this.connection.query<BudgetLockRow>(
      `SELECT
         b.limit_minor AS budget_limit_minor,
         b.spent_minor,
         b.currency AS budget_currency,
         b.status AS budget_status,
         b.period_start,
         b.period_end,
         p.budget_limit_minor AS policy_budget_limit_minor,
         p.currency AS policy_currency,
         p.enabled AS policy_enabled,
         p.revoked_at AS policy_revoked_at,
         p.valid_from AS policy_valid_from,
         p.valid_until AS policy_valid_until,
         a.idempotency_key AS action_idempotency_key,
         a.estimated_amount_minor AS action_estimated_amount_minor,
         a.currency AS action_currency
       FROM budgets b
       JOIN permission_policies p
         ON p.tenant_id = b.tenant_id AND p.budget_id = b.id
       JOIN business_actions a
         ON a.tenant_id = p.tenant_id
        AND a.id = $4
        AND a.integration_id = p.integration_id
        AND a.capability = p.capability
       WHERE b.tenant_id = $1 AND b.id = $2 AND p.id = $3
       FOR UPDATE OF b, p`,
      [context.tenantId, request.budgetId, request.policyId, request.actionId],
    );

    if (locked.rows.length !== 1) {
      return { outcome: "denied", reason: "budget_inactive" };
    }

    const budget = locked.rows[0];
    if (
      budget.budget_status !== "active" ||
      new Date(budget.period_start).getTime() > Date.parse(context.now) ||
      new Date(budget.period_end).getTime() <= Date.parse(context.now) ||
      !budget.policy_enabled ||
      budget.policy_revoked_at !== null ||
      new Date(budget.policy_valid_from).getTime() > Date.parse(context.now) ||
      (budget.policy_valid_until !== null && new Date(budget.policy_valid_until).getTime() <= Date.parse(context.now))
    ) {
      return { outcome: "denied", reason: "budget_inactive" };
    }

    if (
      budget.action_idempotency_key !== request.idempotencyKey ||
      budget.action_estimated_amount_minor === null ||
      integer(budget.action_estimated_amount_minor) !== request.amountMinor
    ) {
      return { outcome: "denied", reason: "idempotency_conflict" };
    }
    if (
      budget.budget_currency !== request.currency ||
      budget.policy_currency !== request.currency ||
      budget.action_currency !== request.currency
    ) {
      return { outcome: "denied", reason: "currency_mismatch" };
    }

    const existing = await this.connection.query<ReservationRow>(
      `SELECT id, budget_id, policy_id, action_id, amount_minor, currency, status
       FROM budget_reservations
       WHERE tenant_id = $1 AND idempotency_key = $2
       LIMIT 1`,
      [context.tenantId, request.idempotencyKey],
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0];
      if (
        row.budget_id !== request.budgetId ||
        row.policy_id !== request.policyId ||
        row.action_id !== request.actionId ||
        row.currency !== request.currency ||
        integer(row.amount_minor) !== request.amountMinor
      ) {
        return { outcome: "denied", reason: "idempotency_conflict" };
      }
      // A settled or released reservation is terminal. Replaying its key
      // must never authorize a second provider call or recreate a reservation.
      if (row.status !== "reserved") {
        return { outcome: "denied", reason: "idempotency_conflict" };
      }
      return { outcome: "already_reserved", reservationId: row.id };
    }

    const budgetLimit = integer(budget.budget_limit_minor);
    const policyLimit = budget.policy_budget_limit_minor === null
      ? budgetLimit
      : integer(budget.policy_budget_limit_minor);
    const effectiveLimit = Math.min(budgetLimit, policyLimit);

    const active = await this.connection.query<{
      total_reserved_minor: string | number;
      policy_reserved_minor: string | number;
    }>(
      `SELECT
         COALESCE(SUM(amount_minor), 0) AS total_reserved_minor,
         COALESCE(SUM(amount_minor) FILTER (WHERE policy_id = $3), 0) AS policy_reserved_minor
       FROM budget_reservations
       WHERE tenant_id = $1 AND budget_id = $2 AND status = 'reserved'`,
      [context.tenantId, request.budgetId, request.policyId],
    );
    const policySpend = await this.connection.query<{ policy_spent_minor: string | number }>(
      `SELECT COALESCE(SUM(amount_minor), 0) AS policy_spent_minor
       FROM budget_ledger
       WHERE tenant_id = $1 AND budget_id = $2 AND policy_id = $3 AND entry_type = 'settle'`,
      [context.tenantId, request.budgetId, request.policyId],
    );

    const committed = integer(budget.spent_minor) + integer(active.rows[0]?.total_reserved_minor ?? 0);
    const projected = committed + request.amountMinor;
    const policyCommitted = integer(policySpend.rows[0]?.policy_spent_minor ?? 0) +
      integer(active.rows[0]?.policy_reserved_minor ?? 0);
    const policyProjected = policyCommitted + request.amountMinor;
    if (
      !Number.isSafeInteger(committed) ||
      !Number.isSafeInteger(projected) ||
      !Number.isSafeInteger(policyCommitted) ||
      !Number.isSafeInteger(policyProjected) ||
      projected > budgetLimit ||
      policyProjected > policyLimit
    ) {
      return { outcome: "denied", reason: "budget_exceeded" };
    }

    const inserted = await this.connection.query<{ id: string }>(
      `INSERT INTO budget_reservations
         (tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'reserved')
       RETURNING id`,
      [context.tenantId, request.budgetId, request.policyId, request.actionId, request.idempotencyKey, request.amountMinor, request.currency],
    );
    const reservationId = inserted.rows[0]?.id;
    if (!reservationId) throw new Error("Reservation insert did not return an ID.");

    await this.connection.query(
      `INSERT INTO budget_ledger
         (tenant_id, budget_id, reservation_id, action_id, policy_id, entry_type, amount_minor, currency, idempotency_key, safe_description)
       VALUES ($1, $2, $3, $4, $5, 'reserve', $6, $7, $8, $9)`,
      [
        context.tenantId,
        request.budgetId,
        reservationId,
        request.actionId,
        request.policyId,
        request.amountMinor,
        request.currency,
        idempotencyToken(request.idempotencyKey, "reserve"),
        "Funds reserved before provider execution.",
      ],
    );

    return { outcome: "reserved", reservationId };
  }

  async settle(context: TenantContext, reservationId: string, actualAmountMinor: number): Promise<void> {
    if (!Number.isSafeInteger(actualAmountMinor) || actualAmountMinor < 0) {
      throw new Error("Actual spend must be a non-negative safe integer.");
    }

    const reservation = await this.lockReservation(context, reservationId);
    if (reservation.status !== "reserved") {
      if (reservation.status === "settled") {
        const priorSettlement = await this.connection.query<{ amount_minor: string | number }>(
          `SELECT amount_minor FROM budget_ledger
           WHERE tenant_id = $1 AND reservation_id = $2 AND entry_type = 'settle'`,
          [context.tenantId, reservationId],
        );
        const priorAmount = integer(priorSettlement.rows[0]?.amount_minor ?? 0);
        if (priorAmount !== actualAmountMinor) {
          throw new Error("Conflicting settlement amount for an already settled reservation.");
        }
        return;
      }
      throw new Error("Only an active reservation can be settled.");
    }

    const reservedAmount = integer(reservation.amount_minor);
    if (actualAmountMinor > reservedAmount) {
      throw new Error("Actual spend exceeds the approved reservation; reconciliation is required.");
    }

    await this.connection.query(
      `UPDATE budget_reservations
       SET status = 'settled', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'reserved'`,
      [context.tenantId, reservationId],
    );

    if (actualAmountMinor > 0) {
      await this.connection.query(
        `UPDATE budgets SET spent_minor = spent_minor + $3
         WHERE tenant_id = $1 AND id = $2`,
        [context.tenantId, reservation.budget_id, actualAmountMinor],
      );
      await this.insertLedger(context, reservation, "settle", actualAmountMinor, idempotencyToken(reservation.idempotency_key, "settle"));
    }

    const remainder = reservedAmount - actualAmountMinor;
    if (remainder > 0) {
      await this.insertLedger(context, reservation, "release", remainder, idempotencyToken(reservation.idempotency_key, "release"));
    }
  }

  async release(context: TenantContext, reservationId: string, reason: string): Promise<void> {
    const reservation = await this.lockReservation(context, reservationId);
    if (reservation.status === "released") return;
    if (reservation.status !== "reserved") {
      throw new Error("Only an active reservation can be released.");
    }

    await this.connection.query(
      `UPDATE budget_reservations
       SET status = 'released', updated_at = now()
       WHERE tenant_id = $1 AND id = $2 AND status = 'reserved'`,
      [context.tenantId, reservationId],
    );
    await this.insertLedger(
      context,
      reservation,
      "release",
      integer(reservation.amount_minor),
      idempotencyToken(reservation.idempotency_key, "release"),
      reason.slice(0, 300),
    );
  }

  private async lockReservation(context: TenantContext, reservationId: string): Promise<LockedReservationRow> {
    const result = await this.connection.query<LockedReservationRow>(
      `SELECT id, tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status
       FROM budget_reservations
       WHERE tenant_id = $1 AND id = $2
       FOR UPDATE`,
      [context.tenantId, reservationId],
    );
    const reservation = result.rows[0];
    if (!reservation) throw new Error("Reservation not found in this tenant.");

    await this.connection.query(
      `SELECT id FROM budgets WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
      [context.tenantId, reservation.budget_id],
    );
    return reservation;
  }

  private async insertLedger(
    context: TenantContext,
    reservation: LockedReservationRow,
    entryType: "settle" | "release",
    amountMinor: number,
    idempotencyKey: string,
    description = entryType === "settle" ? "Provider-confirmed spend settled." : "Unused reservation released.",
  ): Promise<void> {
    if (amountMinor <= 0) return;
    await this.connection.query(
      `INSERT INTO budget_ledger
         (tenant_id, budget_id, reservation_id, action_id, policy_id, entry_type, amount_minor, currency, idempotency_key, safe_description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
      [
        context.tenantId,
        reservation.budget_id,
        reservation.id,
        reservation.action_id,
        reservation.policy_id,
        entryType,
        amountMinor,
        reservation.currency,
        idempotencyKey,
        description,
      ],
    );
  }
}
