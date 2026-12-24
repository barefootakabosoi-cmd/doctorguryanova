import { describe, expect, it, vi } from "vitest";
import { PostgresTenantJobQueue } from "../packages/ai-business-director-jobs/src/jobs";
import type { SqlConnection } from "../packages/ai-business-director-postgres/src/sql";

const tenant = "11111111-1111-4111-8111-111111111111";
const jobId = "22222222-2222-4222-8222-222222222222";
function connection(rows: Record<string, unknown>[] = []): SqlConnection {
  return {
    query: vi.fn(async () => ({ rows, rowCount: rows.length })) as unknown as SqlConnection["query"],
    release: vi.fn(),
  };
}
describe("PostgresTenantJobQueue", () => {
  it("rejects cross-tenant enqueue before SQL", async () => {
    const db = connection();
    const queue = new PostgresTenantJobQueue(db, tenant);
    await expect(queue.enqueue({
      id: jobId, tenantId: "33333333-3333-4333-8333-333333333333",
      type: "seo.scan", payload: {}, dedupeKey: "daily:2026-12-24",
      runAfter: "2026-12-24T00:00:00.000Z",
    })).rejects.toThrow("tenant_mismatch");
    expect(db.query).not.toHaveBeenCalled();
  });
  it("rejects malformed tenant and schedule data", async () => {
    expect(() => new PostgresTenantJobQueue(connection(), "not-a-uuid")).toThrow("invalid_tenant_id");
    const queue = new PostgresTenantJobQueue(connection(), tenant);
    await expect(queue.enqueue({
      id: jobId, tenantId: tenant, type: "SEO SCAN", payload: {},
      dedupeKey: "daily", runAfter: "tomorrow",
    })).rejects.toThrow("invalid_job_identity");
  });
  it("bounds lease values and worker identifiers", async () => {
    const queue = new PostgresTenantJobQueue(connection(), tenant);
    await expect(queue.claim("worker", 1)).rejects.toThrow("invalid_job_lease");
    await expect(queue.claim("worker; DROP TABLE jobs", 60)).rejects.toThrow("invalid_job_lease");
  });
  it("claims only within tenant and uses row-lock-safe SQL", async () => {
    const db = connection();
    const queue = new PostgresTenantJobQueue(db, tenant);
    await queue.claim("worker-1", 60);
    const [sql, params] = (db.query as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(sql)).toContain("FOR UPDATE SKIP LOCKED");
    expect(String(sql)).toContain("tenant_id=$1");
    expect(params[0]).toBe(tenant);
  });
});
