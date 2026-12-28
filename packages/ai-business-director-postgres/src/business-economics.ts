import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { BusinessEconomics } from "../../ai-business-director-business-profile/src/business-profile";
import type { SqlConnection, SqlPool, TenantMembershipAuthorizer } from "./sql";

type Row = Record<string, unknown>;

export interface BusinessEconomicsInput {
  periodStart: string;
  periodEnd: string;
  monthlyRevenueMinor: number;
  variableCostsMinor: number;
  fixedCostsMinor: number;
  marketingCostsMinor: number;
  newCustomers: number;
}

export interface BusinessEconomicsSnapshot {
  tenantId: string;
  currency: string;
  version: number;
  economics: BusinessEconomics | null;
}

function asObject(value: unknown): Record<string, unknown> {
  const parsed = typeof value === "string" ? JSON.parse(value) as unknown : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function mapEconomics(value: unknown, currency: string): BusinessEconomics | null {
  if (value === null || value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("business_economics_record_invalid");
  const item = value as Record<string, unknown>;
  const numeric = [item.monthlyRevenueMinor, item.variableCostsMinor, item.fixedCostsMinor, item.marketingCostsMinor, item.newCustomers];
  if (typeof item.periodStart !== "string" || !validDate(item.periodStart) ||
      typeof item.periodEnd !== "string" || !validDate(item.periodEnd) || item.periodStart > item.periodEnd ||
      typeof item.updatedAt !== "string" || !Number.isFinite(Date.parse(item.updatedAt)) ||
      item.currency !== currency || item.source !== "owner_provided" ||
      !numeric.every(number => typeof number === "number" && Number.isSafeInteger(number) && number >= 0)) {
    throw new Error("business_economics_record_invalid");
  }
  return item as unknown as BusinessEconomics;
}

function validateInput(input: BusinessEconomicsInput, currency: string): void {
  if (!validDate(input.periodStart) || !validDate(input.periodEnd) || input.periodStart > input.periodEnd) {
    throw new Error("business_economics_period_invalid");
  }
  if (input.periodEnd > new Date().toISOString().slice(0, 10)) throw new Error("business_economics_future_period");
  if (![input.monthlyRevenueMinor, input.variableCostsMinor, input.fixedCostsMinor,
        input.marketingCostsMinor, input.newCustomers].every(value => Number.isSafeInteger(value) && value >= 0)) {
    throw new Error("business_economics_values_invalid");
  }
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error("business_economics_currency_invalid");
}

/**
 * Tenant-scoped persistence for aggregate owner-entered economics.
 * It changes only the Business Profile JSON economics key and profile version.
 */
export class PostgresBusinessEconomicsRepository {
  constructor(private readonly connection: SqlConnection) {}

  async get(context: TenantContext): Promise<BusinessEconomicsSnapshot | null> {
    const result = await this.connection.query<Row>(
      `SELECT tenant_id, currency, profile, version
       FROM business_profiles
       WHERE tenant_id = $1
       LIMIT 1`,
      [context.tenantId],
    );
    const row = result.rows[0];
    if (!row) return null;
    if (String(row.tenant_id) !== context.tenantId) throw new Error("business_economics_tenant_mismatch");
    const profile = asObject(row.profile);
    const currency = String(row.currency).trim();
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error("business_economics_currency_invalid");
    const economics = mapEconomics(profile.economics, currency);
    const version = Number(row.version);
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("business_profile_version_invalid");
    return {
      tenantId: String(row.tenant_id),
      currency,
      version,
      economics,
    };
  }

  async save(context: TenantContext, input: BusinessEconomicsInput, expectedVersion: number): Promise<BusinessEconomicsSnapshot> {
    if (context.actor.type !== "owner") throw new Error("business_economics_owner_required");
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new Error("business_economics_version_invalid");

    const current = await this.connection.query<Row>(
      `SELECT tenant_id, currency, profile, version
       FROM business_profiles
       WHERE tenant_id = $1
       LIMIT 1
       FOR UPDATE`,
      [context.tenantId],
    );
    const row = current.rows[0];
    if (!row) throw new Error("business_profile_not_found");
    if (String(row.tenant_id) !== context.tenantId) throw new Error("business_economics_tenant_mismatch");
    const version = Number(row.version);
    if (version !== expectedVersion) throw new Error("business_profile_version_conflict");
    const currency = String(row.currency).trim();
    validateInput(input, currency);

    const now = new Date().toISOString();
    const economics: BusinessEconomics = {
      ...input,
      currency,
      updatedAt: now,
      source: "owner_provided",
    };
    const profile = asObject(row.profile);
    const updatedProfile = { ...profile, economics, updatedAt: now };
    const updated = await this.connection.query<Row>(
      `UPDATE business_profiles
       SET profile = $3::jsonb,
           version = version + 1,
           updated_at = $4::timestamptz
       WHERE tenant_id = $1 AND version = $2
       RETURNING version`,
      [context.tenantId, expectedVersion, JSON.stringify(updatedProfile), now],
    );
    if (updated.rowCount !== 1) throw new Error("business_profile_version_conflict");
    await this.connection.query(
      `INSERT INTO audit_events
       (tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id, occurred_at)
       VALUES ($1,'owner',$2,'business_economics.updated','business_profile',$1,$3,$4,$5::timestamptz)`,
      [
        context.tenantId,
        context.actor.id ?? null,
        `Owner updated aggregate business economics for ${input.periodStart}–${input.periodEnd}.`,
        context.correlationId,
        now,
      ],
    );
    const nextVersion = Number(updated.rows[0]?.version);
    if (!Number.isSafeInteger(nextVersion) || nextVersion !== expectedVersion + 1) {
      throw new Error("business_profile_version_update_invalid");
    }
    return { tenantId: context.tenantId, currency, version: nextVersion, economics };
  }
}

/** Dedicated profile-writer UoW. Never pass the read-only runtime pool here. */
export class PostgresBusinessEconomicsUnitOfWork {
  constructor(
    private readonly pool: SqlPool,
    private readonly membership: TenantMembershipAuthorizer<TenantContext>,
  ) {}

  async run<T>(context: TenantContext, callback: (repository: PostgresBusinessEconomicsRepository) => Promise<T>): Promise<T> {
    await this.membership.assertActiveMembership(context);
    const connection = await this.pool.connect();
    let open = false;
    let discard = false;
    try {
      await connection.query("BEGIN");
      open = true;
      await connection.query("SELECT set_config('app.tenant_id', $1, true)", [context.tenantId]);
      await this.membership.assertActiveMembershipInTransaction(context, connection);
      const result = await callback(new PostgresBusinessEconomicsRepository(connection));
      await connection.query("COMMIT");
      open = false;
      return result;
    } catch (error) {
      if (open) {
        try { await connection.query("ROLLBACK"); } catch { discard = true; }
      }
      throw error;
    } finally {
      connection.release(discard);
    }
  }
}
