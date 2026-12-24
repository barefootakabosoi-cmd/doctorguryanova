import { describe, expect, it, vi } from "vitest";
import { PostgresTenantMemoryStore } from "../packages/ai-business-director-memory/src/memory";
import type { SqlConnection } from "../packages/ai-business-director-postgres/src/sql";

const tenant = "11111111-1111-4111-8111-111111111111";
const id = "22222222-2222-4222-8222-222222222222";
function connection(): SqlConnection {
  return {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })) as unknown as SqlConnection["query"],
    release: vi.fn(),
  };
}
const record = {
  id, tenantId: tenant, type: "strategy" as const,
  content: { objective: "organic leads", decision: "read-only first" },
  confidence: 0.8, observedAt: "2026-12-24T00:00:00.000Z",
  expiresAt: "2027-01-24T00:00:00.000Z",
};
describe("PostgresTenantMemoryStore", () => {
  it("writes only to its bound tenant with parameterized SQL", async () => {
    const db = connection();
    await new PostgresTenantMemoryStore(db, tenant).remember(record);
    expect(db.query).toHaveBeenCalledOnce();
    const [sql, values] = (db.query as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(sql)).toContain("INSERT INTO memory_records");
    expect(values[1]).toBe(tenant);
  });
  it("rejects cross-tenant memory before SQL", async () => {
    const db = connection();
    await expect(new PostgresTenantMemoryStore(db, tenant).remember({
      ...record, tenantId: "33333333-3333-4333-8333-333333333333",
    })).rejects.toThrow("tenant_mismatch");
    expect(db.query).not.toHaveBeenCalled();
  });
  it("rejects clinical and credential-bearing content", async () => {
    const db = connection();
    const store = new PostgresTenantMemoryStore(db, tenant);
    await expect(store.remember({ ...record, content: { diagnosis: "..." } })).rejects.toThrow("unsafe_memory_content");
    await expect(store.remember({ ...record, content: { api_key: "secret" } })).rejects.toThrow("unsafe_memory_content");
    await expect(store.remember({ ...record, content: { note: "Bearer abc.def.ghi" } })).rejects.toThrow("unsafe_memory_content");
    expect(db.query).not.toHaveBeenCalled();
  });
  it("validates expiry, confidence and bounded retention queries", async () => {
    const store = new PostgresTenantMemoryStore(connection(), tenant);
    await expect(store.remember({ ...record, expiresAt: record.observedAt })).rejects.toThrow("invalid_memory_retention");
    await expect(store.remember({ ...record, confidence: 1.1 })).rejects.toThrow("invalid_memory_confidence");
    await expect(store.recall("strategy", 101)).rejects.toThrow("invalid_memory_query");
  });
  it("prunes only expired tenant rows with a bounded batch", async () => {
    const db = connection();
    const store = new PostgresTenantMemoryStore(db, tenant);
    await store.pruneExpired("2026-12-24T00:00:00.000Z", 20);
    const [sql, values] = (db.query as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(String(sql)).toContain("FOR UPDATE SKIP LOCKED");
    expect(String(sql)).toContain("DELETE FROM memory_records");
    expect(values[0]).toBe(tenant);
  });
});
