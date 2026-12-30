import { describe, expect, it } from "vitest";
import type { TenantId, IntegrationId } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import { connectorCatalog } from "../packages/ai-business-director-discovery/src";
import {
  IntegrationLifecycleManager, IntegrationLifecycleError, buildConnectionPlan,
  type IntegrationLifecycleRecord, type IntegrationLifecycleStore, type LifecycleAuditEvent,
} from "../packages/ai-business-director-integration-lifecycle/src";

const tenantId = "tenant-a" as TenantId;
const integrationId = "integration-a" as IntegrationId;
const now = "2026-12-24T01:00:00Z";
const googleReadScope = "https://www.googleapis.com/auth/webmasters.readonly";
const owner: TenantContext = { tenantId, actor: { type: "owner", id: "owner-a" }, correlationId: "corr-a", now };
const member: TenantContext = { ...owner, actor: { type: "member", id: "member-a" } };
const system: TenantContext = { ...owner, actor: { type: "system", id: "trusted-callback" } };
class MemoryStore implements IntegrationLifecycleStore {
  record: IntegrationLifecycleRecord | null = null;
  events: LifecycleAuditEvent[] = [];
  async get(ctx: TenantContext, id: IntegrationId) {
    return this.record?.tenantId === ctx.tenantId && this.record.integrationId === id ? this.record : null;
  }
  async transact<T>(ctx: TenantContext, id: IntegrationId, operation: (current: IntegrationLifecycleRecord | null) => { next: IntegrationLifecycleRecord; result: T; audit: LifecycleAuditEvent }): Promise<T> {
    const current = this.record?.tenantId === ctx.tenantId && this.record.integrationId === id ? this.record : null;
    const outcome = operation(current);
    if (outcome.next.tenantId !== ctx.tenantId || outcome.next.integrationId !== id || outcome.audit.tenantId !== ctx.tenantId) throw new Error("tenant boundary");
    this.record = outcome.next;
    this.events.push(outcome.audit);
    return outcome.result;
  }
}
const liveCatalog = connectorCatalog.map((entry) => entry.provider === "google-search-console" ? { ...entry, lifecycle: "adapter_available" as const } : entry);
const adapterAvailable = { hasAdapter: (provider: string, capability: string) => provider === "google-search-console" && capability === "seo.search-performance.read" };

describe("integration lifecycle manager", () => {
  it("does not mistake a catalog entry for a live adapter", () => {
    const plan = buildConnectionPlan({ tenantId, provider: "google-search-console", catalog: connectorCatalog, requestedCapabilities: ["seo.search-performance.read"], adapters: { hasAdapter: () => false } });
    expect(plan.state).toBe("catalog_only");
    expect(plan.adapterAvailable).toBe(false);
  });

  it("does not create connection requests for unknown providers", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    const plan = await manager.requestConnection(owner, { integrationId, provider: "made-up-provider", requestedCapabilities: ["x.read"] });
    expect(plan.state).toBe("unsupported");
    expect(store.record).toBeNull();
  });

  it("requires a real adapter before owner approval can be requested", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, { hasAdapter: () => false });
    const plan = await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    expect(plan.state).toBe("catalog_only");
    expect(store.record).toBeNull();
  });

  it("requires owner approval and exact least-privilege scopes before authorization", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    await expect(manager.approveConnection(member, integrationId, [googleReadScope])).rejects.toMatchObject({ code: "not_owner" });
    await expect(manager.approveConnection(owner, integrationId, [])).rejects.toMatchObject({ code: "scope_mismatch" });
    const approved = await manager.approveConnection(owner, integrationId, [googleReadScope]);
    expect(approved.state).toBe("authorization_pending");
    expect(approved.ownerApprovedAt).toBe(now);
  });

  it("rejects provider authorization that grants fewer scopes than approved", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    await manager.approveConnection(owner, integrationId, [googleReadScope]);
    await expect(manager.recordAuthorization(system, integrationId, { outcome: "connected", grantedScopes: [] })).rejects.toMatchObject({ code: "scope_mismatch" });
    await expect(manager.recordAuthorization(system, integrationId, { outcome: "connected", grantedScopes: [googleReadScope, "unapproved.write"] })).rejects.toMatchObject({ code: "scope_mismatch" });
  });

  it("does not allow a browser owner to forge provider authorization or health results", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    await manager.approveConnection(owner, integrationId, [googleReadScope]);
    await expect(manager.recordAuthorization(owner, integrationId, { outcome: "connected", grantedScopes: [googleReadScope] })).rejects.toMatchObject({ code: "not_owner" });
    await expect(manager.recordHealth(owner, integrationId, "healthy")).rejects.toMatchObject({ code: "not_owner" });
  });

  it("tracks connection health and forces reauthorization after credential expiry", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    await manager.approveConnection(owner, integrationId, [googleReadScope]);
    await manager.recordAuthorization(system, integrationId, { outcome: "connected", grantedScopes: [googleReadScope], credentialExpiresAt: "2026-12-25T01:00:00Z" });
    const degraded = await manager.recordHealth(system, integrationId, "degraded", "rate_limited");
    expect(degraded.state).toBe("degraded");
    const expiredCtx = { ...owner, now: "2026-12-26T01:00:00Z" };
    const expired = await manager.recordHealth({ ...system, now: expiredCtx.now }, integrationId, "healthy");
    expect(expired.state).toBe("reauthorization_required");
    expect(expired.lastSafeErrorCode).toBe("credential_expired");
  });

  it("requires owner action to disconnect and records a redacted audit event", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    await manager.approveConnection(owner, integrationId, [googleReadScope]);
    await manager.recordAuthorization(system, integrationId, { outcome: "connected", grantedScopes: [googleReadScope] });
    await expect(manager.disconnect(member, integrationId)).rejects.toMatchObject({ code: "not_owner" });
    const disconnected = await manager.disconnect(owner, integrationId);
    expect(disconnected.state).toBe("disconnected");
    expect(disconnected.grantedScopes).toEqual([]);
    expect(store.events.at(-1)?.eventType).toBe("integration.disconnected");
    expect(store.events.at(-1)?.safeSummary).not.toMatch(/token|secret|password/i);
  });

  it("rejects unsupported capabilities and cross-tenant records", async () => {
    const store = new MemoryStore();
    const manager = new IntegrationLifecycleManager(store, liveCatalog, adapterAvailable);
    expect(() => buildConnectionPlan({ tenantId, provider: "google-search-console", catalog: liveCatalog, requestedCapabilities: ["seo.page.publish"], adapters: adapterAvailable })).toThrow(IntegrationLifecycleError);
    await manager.requestConnection(owner, { integrationId, provider: "google-search-console", requestedCapabilities: ["seo.search-performance.read"] });
    const otherTenant = { ...owner, tenantId: "tenant-b" as TenantId };
    await expect(manager.approveConnection(otherTenant, integrationId, [googleReadScope])).rejects.toMatchObject({ code: "record_not_found" });
  });
});
