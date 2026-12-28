import { describe, expect, it } from "vitest";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { TenantId } from "../packages/ai-business-director-core/src/contracts";
import { PostgresBusinessEconomicsRepository } from "../packages/ai-business-director-postgres/src/business-economics";
import type { SqlConnection, SqlQueryResult } from "../packages/ai-business-director-postgres/src/sql";

const tenantId = "11111111-1111-4111-8111-111111111111" as TenantId;
const ownerContext: TenantContext = {
  tenantId,
  actor: { type: "owner", id: "owner-1" },
  correlationId: "economics-test",
  now: "2026-12-28T00:00:00.000Z",
};

class EconomicsConnection implements SqlConnection {
  row: Record<string, unknown> = {
    tenant_id: tenantId,
    currency: "EUR",
    version: 3,
    profile: { identity: { publicName: "Example" }, measurement: { metricDefinitions: [] } },
  };
  readonly statements: string[] = [];

  async query<Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []): Promise<SqlQueryResult<Row>> {
    this.statements.push(sql.replace(/\\s+/g, " ").trim());
    if (sql.includes("FROM business_profiles")) {
      return { rows: [this.row as Row], rowCount: 1 };
    }
    if (sql.includes("UPDATE business_profiles")) {
      const expectedVersion = Number(values[1]);
      if (expectedVersion !== Number(this.row.version)) return { rows: [], rowCount: 0 };
      this.row = {
        ...this.row,
        profile: JSON.parse(String(values[2])),
        version: expectedVersion + 1,
      };
      return { rows: [{ version: this.row.version } as Row], rowCount: 1 };
    }
    if (sql.includes("INSERT INTO audit_events")) return { rows: [], rowCount: 1 };
    throw new Error("unexpected_test_sql");
  }

  release(): void {}
}

const currentPeriodEnd = new Date().toISOString().slice(0, 10);
const currentPeriodStart = `${currentPeriodEnd.slice(0, 7)}-01`;

const input = {
  periodStart: currentPeriodStart,
  periodEnd: currentPeriodEnd,
  monthlyRevenueMinor: 1250000,
  variableCostsMinor: 250000,
  fixedCostsMinor: 300000,
  marketingCostsMinor: 100000,
  newCustomers: 12,
};

describe("Postgres Business Profile economics repository", () => {
  it("persists owner economics without overwriting other profile fields and advances the version", async () => {
    const connection = new EconomicsConnection();
    const repository = new PostgresBusinessEconomicsRepository(connection);
    const saved = await repository.save(ownerContext, input, 3);

    expect(saved.version).toBe(4);
    expect(saved.currency).toBe("EUR");
    expect(saved.economics).toMatchObject({
      ...input,
      currency: "EUR",
      source: "owner_provided",
    });
    const profile = connection.row.profile as Record<string, unknown>;
    expect(profile.identity).toEqual({ publicName: "Example" });
    expect(profile.measurement).toEqual({ metricDefinitions: [] });
    expect(profile.economics).toMatchObject(input);
    expect(connection.statements.some(sql => sql.includes("FOR UPDATE"))).toBe(true);
    expect(connection.statements.some(sql => sql.includes("INSERT INTO audit_events"))).toBe(true);
  });

  it("returns persisted economics and rejects stale versions or non-owner writes", async () => {
    const connection = new EconomicsConnection();
    const repository = new PostgresBusinessEconomicsRepository(connection);
    const saved = await repository.save(ownerContext, input, 3);
    const loaded = await repository.get(ownerContext);
    expect(loaded?.version).toBe(4);
    expect(loaded?.economics).toEqual(saved.economics);

    await expect(repository.save(ownerContext, input, 3)).rejects.toThrow("business_profile_version_conflict");
    await expect(repository.save({
      ...ownerContext,
      actor: { type: "member", id: "member-1" },
    }, input, 4)).rejects.toThrow("business_economics_owner_required");
  });

  it("rejects malformed periods and unsafe monetary values", async () => {
    const connection = new EconomicsConnection();
    const repository = new PostgresBusinessEconomicsRepository(connection);
    await expect(repository.save(ownerContext, { ...input, periodStart: "2026-02-30" }, 3))
      .rejects.toThrow("business_economics_period_invalid");
    await expect(repository.save(ownerContext, { ...input, monthlyRevenueMinor: Number.MAX_SAFE_INTEGER + 1 }, 3))
      .rejects.toThrow("business_economics_values_invalid");
  });
});
