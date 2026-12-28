import { describe, expect, it, vi } from "vitest";
import { PostgresTenantMembershipAuthorizer } from "../packages/ai-business-director-postgres/src/membership-authorizer";
import type { SqlConnection, SqlPool } from "../packages/ai-business-director-postgres/src/sql";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";

function makePool(rows: Array<Record<string, unknown>>) {
  const calls: Array<{ sql: string; values?: readonly unknown[] }> = [];
  const connection = {
    query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
      calls.push({ sql, values });
      return { rows: sql.includes("SELECT m.tenant_id") ? rows : sql.includes("lock_active_owner_membership") ? [{ authorized: rows.length === 1 }] : [], rowCount: rows.length };
    }),
    release: vi.fn(),
  } as unknown as SqlConnection;
  const pool: SqlPool = { connect: vi.fn(async () => connection) };
  return { pool, connection, calls };
}

const activeOwner = {
  tenant_id: "00000000-0000-4000-8000-000000000001",
  owner_id: "00000000-0000-4000-8000-000000000002",
  role: "owner",
};

describe("PostgreSQL tenant membership authorizer", () => {
  it("derives tenant and owner identity from the authenticated subject", async () => {
    const { pool, calls, connection } = makePool([activeOwner]);
    const authorizer = new PostgresTenantMembershipAuthorizer(pool, "basic-auth:trusted-subject");

    const context = await authorizer.resolveContext("correlation-1", "2026-12-24T10:00:00.000Z");

    expect(context).toEqual({
      tenantId: activeOwner.tenant_id,
      actor: { type: "owner", id: activeOwner.owner_id },
      correlationId: "correlation-1",
      now: "2026-12-24T10:00:00.000Z",
    });
    expect(calls[0]).toEqual({ sql: "BEGIN", values: undefined });
    expect(calls[1]).toEqual({
      sql: "SELECT set_config('app.actor_subject', $1, true)",
      values: ["basic-auth:trusted-subject"],
    });
    expect(calls[2].sql).toContain("o.external_subject = $1");
    expect(calls[2].sql).toContain("m.status = 'active'");
    expect(calls[2].sql).toContain("m.role = 'owner'");
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it("rejects users without an active owner membership", async () => {
    const { pool } = makePool([]);
    const authorizer = new PostgresTenantMembershipAuthorizer(pool, "basic-auth:unknown");
    await expect(authorizer.resolveContext("correlation-2")).rejects.toThrow(
      "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED",
    );
  });

  it("requires explicit server-side tenant selection when the owner has multiple businesses", async () => {
    const { pool } = makePool([activeOwner, { ...activeOwner, tenant_id: "00000000-0000-4000-8000-000000000003" }]);
    const authorizer = new PostgresTenantMembershipAuthorizer(pool, "basic-auth:multi-tenant-owner");
    await expect(authorizer.resolveContext("correlation-3")).rejects.toThrow(
      "BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED",
    );
  });

  it("rechecks the exact owner membership inside the tenant transaction and locks it", async () => {
    const { pool, calls } = makePool([activeOwner]);
    const authorizer = new PostgresTenantMembershipAuthorizer(pool, "basic-auth:trusted-subject");
    const context: TenantContext = {
      tenantId: activeOwner.tenant_id as TenantContext["tenantId"],
      actor: { type: "owner", id: activeOwner.owner_id },
      correlationId: "correlation-4",
      now: "2026-12-24T10:00:00.000Z",
    };
    const connection = {
      query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
        calls.push({ sql, values });
        return { rows: sql.includes("SELECT m.tenant_id") ? [activeOwner] : sql.includes("lock_active_owner_membership") ? [{ authorized: true }] : [], rowCount: 1 };
      }),
      release: vi.fn(),
    } as unknown as SqlConnection;

    await authorizer.assertActiveMembershipInTransaction(context, connection);

    expect(calls[0]).toEqual({
      sql: "SELECT set_config('app.tenant_id', $1, true)",
      values: [context.tenantId],
    });
    expect(calls[1]).toEqual({
      sql: "SELECT set_config('app.actor_subject', $1, true)",
      values: ["basic-auth:trusted-subject"],
    });
    expect(calls[2].sql).toContain("lock_active_owner_membership");
    expect(calls[2].values).toEqual(["basic-auth:trusted-subject", context.tenantId, activeOwner.owner_id]);
  });

  it("rejects an inactive or mismatched membership during transaction revalidation", async () => {
    const { pool } = makePool([]);
    const authorizer = new PostgresTenantMembershipAuthorizer(pool, "basic-auth:trusted-subject");
    const context: TenantContext = {
      tenantId: activeOwner.tenant_id as TenantContext["tenantId"],
      actor: { type: "owner", id: activeOwner.owner_id },
      correlationId: "correlation-5",
      now: "2026-12-24T10:00:00.000Z",
    };
    const connection = {
      query: vi.fn(async (sql: string) => ({
        rows: sql.includes("SELECT m.tenant_id") ? [] : [],
        rowCount: 0,
      })),
      release: vi.fn(),
    } as unknown as SqlConnection;

    await expect(authorizer.assertActiveMembershipInTransaction(context, connection)).rejects.toThrow(
      "BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED",
    );
  });
});
