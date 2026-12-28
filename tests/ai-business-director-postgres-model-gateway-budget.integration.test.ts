import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SqlConnection, SqlPool } from "../packages/ai-business-director-postgres/src/sql";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { TenantId, IntegrationId } from "../packages/ai-business-director-core/src/contracts";
import { PostgresTenantMembershipAuthorizer } from "../packages/ai-business-director-postgres/src/membership-authorizer";
import { PostgresTenantUnitOfWork } from "../packages/ai-business-director-postgres/src/transaction";
import { createPostgresTenantRepositoryFactory } from "../packages/ai-business-director-postgres/src/repositories";
import { PostgresModelGatewayBudget } from "../packages/ai-business-director-postgres/src/model-gateway-budget";

const databaseUrl = process.env.AI_BD_TEST_DATABASE_URL;
const integrationSuite = databaseUrl ? describe : describe.skip;

type Fixture = {
  tenantId: TenantId;
  integrationId: IntegrationId;
  budgetId: string;
  policyId: string;
  ownerId: string;
  externalSubject: string;
  context: TenantContext;
};

integrationSuite("Postgres Model Gateway budget bridge (real PostgreSQL)", () => {
  let client: ReturnType<typeof postgres>;
  let pool: SqlPool;
  const fixtures: Fixture[] = [];

  beforeAll(async () => {
    client = postgres(databaseUrl!, { max: 6, connect_timeout: 10 });
    pool = {
      connect: async (): Promise<SqlConnection> => {
        const reserved = await client.reserve();
        await reserved.unsafe("SET search_path TO ai_business_director, pg_catalog");
        return {
          query: async <Row = Record<string, unknown>>(text: string, values: readonly unknown[] = []) => {
            const result = await reserved.unsafe(text, [...values] as never[]);
            return { rows: result as unknown as Row[], rowCount: result.count };
          },
          release: () => reserved.release(),
        };
      },
    };
  });

  afterAll(async () => {
    // CI uses an ephemeral PostgreSQL service database. Keep uniquely named
    // fixtures intact until the job ends so a failed run remains diagnosable.
    await client.end({ timeout: 5 });
  });

  async function createFixture(label: string): Promise<Fixture> {
    const externalSubject = `ci-model-budget-${label}-${randomUUID()}`;
    const connection = await pool.connect();
    try {
      const tenant = await connection.query<{ id: string }>(
        "INSERT INTO tenants (slug, display_name) VALUES ($1, $2) RETURNING id",
        [`model-budget-${label}-${randomUUID().slice(0, 8)}`, "Model Gateway integration test"],
      );
      const tenantId = tenant.rows[0].id as TenantId;
      const owner = await connection.query<{ id: string }>(
        "INSERT INTO owners (external_subject, display_name) VALUES ($1, $2) RETURNING id",
        [externalSubject, "Model Gateway integration test owner"],
      );
      const ownerId = owner.rows[0].id;
      await connection.query(
        "INSERT INTO tenant_memberships (tenant_id, owner_id, role, status) VALUES ($1, $2, 'owner', 'active')",
        [tenantId, ownerId],
      );
      const integration = await connection.query<{ id: string }>(
        `INSERT INTO integration_instances
          (tenant_id, provider, display_name, status, capabilities, connected_at)
         VALUES ($1, 'ci-model-provider', 'CI Model Gateway', 'connected', '[]'::jsonb, now())
         RETURNING id`,
        [tenantId],
      );
      const integrationId = integration.rows[0].id as IntegrationId;
      const budget = await connection.query<{ id: string }>(
        `INSERT INTO budgets
          (tenant_id, name, scope, limit_minor, currency, period_start, period_end)
         VALUES ($1, $2, 'tenant', 5000, 'EUR', now() - interval '1 day', now() + interval '30 days')
         RETURNING id`,
        [tenantId, `Model Gateway ${label} budget`],
      );
      const budgetId = budget.rows[0].id;
      const policy = await connection.query<{ id: string }>(
        `INSERT INTO permission_policies
          (tenant_id, integration_id, capability, resource_pattern, enabled, approval_mode,
           max_amount_minor, budget_limit_minor, currency, valid_from, created_by, budget_id)
         VALUES ($1, $2, 'model.generate', 'model-gateway', true, 'never',
                 500, 500, 'EUR', now() - interval '1 day', $3, $4)
         RETURNING id`,
        [tenantId, integrationId, ownerId, budgetId],
      );
      const fixture: Fixture = {
        tenantId, integrationId, budgetId, policyId: policy.rows[0].id, ownerId, externalSubject,
        context: {
          tenantId,
          actor: { type: "owner", id: ownerId },
          correlationId: `model-budget-${label}`,
          now: new Date().toISOString(),
        },
      };
      fixtures.push(fixture);
      return fixture;
    } finally {
      connection.release();
    }
  }

  function createBudget(fixture: Fixture): PostgresModelGatewayBudget {
    const membership = new PostgresTenantMembershipAuthorizer(pool, fixture.externalSubject);
    const unitOfWork = new PostgresTenantUnitOfWork(pool, membership, createPostgresTenantRepositoryFactory());
    return new PostgresModelGatewayBudget(fixture.context, unitOfWork, {
      integrationId: fixture.integrationId,
      budgetId: fixture.budgetId,
      policyId: fixture.policyId,
      capability: "model.generate",
      currency: "EUR",
    });
  }

  it("persists one reservation across retries and settles the provider-confirmed amount in the ledger", async () => {
    const fixture = await createFixture("settle");
    const budget = createBudget(fixture);
    const key = `discovery:${randomUUID()}`;

    expect(await budget.reserve(fixture.tenantId, 250, "EUR", key)).toBe(true);
    expect(await budget.reserve(fixture.tenantId, 250, "EUR", key)).toBe(true);

    const connection = await pool.connect();
    try {
      const before = await connection.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM budget_reservations WHERE tenant_id = $1 AND idempotency_key = $2",
        [fixture.tenantId, key],
      );
      expect(Number(before.rows[0].count)).toBe(1);
    } finally {
      connection.release();
    }

    await budget.settle(fixture.tenantId, key, 175);
    await budget.settle(fixture.tenantId, key, 175);
    expect(await budget.reserve(fixture.tenantId, 250, "EUR", key)).toBe(false);

    const verify = await pool.connect();
    try {
      const reservation = await verify.query<{ status: string }>(
        "SELECT status FROM budget_reservations WHERE tenant_id = $1 AND idempotency_key = $2",
        [fixture.tenantId, key],
      );
      const totals = await verify.query<{ spent_minor: string; settled: string; released: string }>(
        `SELECT b.spent_minor::text AS spent_minor,
                (SELECT COALESCE(SUM(amount_minor), 0)::text FROM budget_ledger
                 WHERE tenant_id = $1 AND idempotency_key = $2 || ':settle') AS settled,
                (SELECT COALESCE(SUM(amount_minor), 0)::text FROM budget_ledger
                 WHERE tenant_id = $1 AND idempotency_key = $2 || ':release') AS released
         FROM budgets b WHERE b.tenant_id = $1 AND b.id = $3`,
        [fixture.tenantId, `budget:${key}`, fixture.budgetId],
      );
      expect(reservation.rows[0].status).toBe("settled");
      expect(Number(totals.rows[0].spent_minor)).toBe(175);
      expect(Number(totals.rows[0].settled)).toBe(175);
      expect(Number(totals.rows[0].released)).toBe(75);
    } finally {
      verify.release();
    }
  });

  it("releases an unused reservation exactly once and refuses cross-tenant settlement", async () => {
    const fixture = await createFixture("release");
    const budget = createBudget(fixture);
    const key = `discovery:${randomUUID()}`;

    expect(await budget.reserve(fixture.tenantId, 300, "EUR", key)).toBe(true);
    await budget.release(fixture.tenantId, key);
    await budget.release(fixture.tenantId, key);
    expect(await budget.reserve(fixture.tenantId, 300, "EUR", key)).toBe(false);
    await expect(budget.settle("99999999-9999-4999-8999-999999999999", key, 10)).rejects.toThrow(
      "model_gateway_budget_tenant_or_idempotency_mismatch",
    );

    const verify = await pool.connect();
    try {
      const reservation = await verify.query<{ status: string }>(
        "SELECT status FROM budget_reservations WHERE tenant_id = $1 AND idempotency_key = $2",
        [fixture.tenantId, key],
      );
      const ledger = await verify.query<{ count: string; total: string }>(
        `SELECT count(*)::text AS count, COALESCE(SUM(amount_minor), 0)::text AS total
         FROM budget_ledger WHERE tenant_id = $1 AND idempotency_key = $2`,
        [fixture.tenantId, `budget:${key}:release`],
      );
      expect(reservation.rows[0].status).toBe("released");
      expect(Number(ledger.rows[0].count)).toBe(1);
      expect(Number(ledger.rows[0].total)).toBe(300);
    } finally {
      verify.release();
    }
  });

  it("enforces cumulative policy limits across distinct model requests", async () => {
    const fixture = await createFixture("cumulative");
    const budget = createBudget(fixture);
    const firstKey = `discovery:${randomUUID()}`;
    const secondKey = `discovery:${randomUUID()}`;

    expect(await budget.reserve(fixture.tenantId, 300, "EUR", firstKey)).toBe(true);
    // Each request is below the per-action cap, but together they exceed the
    // owner's standing 500-minor-unit policy ceiling.
    expect(await budget.reserve(fixture.tenantId, 250, "EUR", secondKey)).toBe(false);

    const verify = await pool.connect();
    try {
      const result = await verify.query<{ total: string; count: string }>(
        `SELECT COALESCE(SUM(amount_minor), 0)::text AS total, count(*)::text AS count
         FROM budget_reservations WHERE tenant_id = $1 AND budget_id = $2 AND status = 'reserved'`,
        [fixture.tenantId, fixture.budgetId],
      );
      expect(Number(result.rows[0].total)).toBe(300);
      expect(Number(result.rows[0].count)).toBe(1);
    } finally {
      verify.release();
    }
  });

});
