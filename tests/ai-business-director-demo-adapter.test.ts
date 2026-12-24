import { describe, expect, it } from "vitest";
import type { ActionId, IntegrationId, TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { AdapterExecutionRequest } from "../packages/ai-business-director-core/src/ports";
import { DemoAdsAdapter } from "../packages/ai-business-director-demo-adapter/src";

const tenantId = "tenant-demo" as TenantId;
const integrationId = "integration-demo" as IntegrationId;

function request(overrides?: Partial<AdapterExecutionRequest>): AdapterExecutionRequest {
  return {
    tenantId,
    idempotencyKey: "idem-1",
    action: {
      id: "action-1" as ActionId,
      tenantId,
      integrationId,
      capability: "ads.campaign.write",
      resourceId: "campaign-demo",
      operation: "pause_campaign",
      parameters: { campaignId: "campaign-demo" },
      idempotencyKey: "idem-1",
      fingerprint: "fingerprint-1",
      requestedBy: "ai",
      createdAt: "2026-12-23T12:00:00.000Z",
    },
    ...overrides,
  };
}

describe("DemoAdsAdapter", () => {
  it("simulates a campaign mutation without external side effects", async () => {
    const adapter = new DemoAdsAdapter();
    const req = request();
    const result = await adapter.execute(req);
    expect(result.safeSummary).toContain("[DEMO ONLY]");
    expect(result.safeSummary).toContain("no external account was changed");
    expect(result.actualCost?.amountMinor).toBe(0);
    expect(await adapter.verify(req, result)).toMatchObject({ verified: true });
  });

  it("returns the same provider result for a repeated idempotency key", async () => {
    const adapter = new DemoAdsAdapter();
    const req = request();
    const first = await adapter.execute(req);
    const second = await adapter.execute(req);
    expect(second.providerRequestId).toBe(first.providerRequestId);
  });

  it("rejects operations outside the explicit allowlist", async () => {
    const adapter = new DemoAdsAdapter();
    const req = request({ action: { ...request().action, operation: "delete_account" } });
    await expect(adapter.execute(req)).rejects.toThrow(/not allowlisted/);
  });

  it("isolates idempotency records by tenant", async () => {
    const adapter = new DemoAdsAdapter();
    const first = await adapter.execute(request());
    const second = await adapter.execute(request({ tenantId: "tenant-other" as TenantId }));
    expect(second.providerRequestId).not.toBe(first.providerRequestId);
  });
});
