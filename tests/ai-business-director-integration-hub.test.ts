import { describe, expect, it, vi } from "vitest";
import type { IntegrationCapability, IntegrationId, TenantId } from "../packages/ai-business-director-core/src/contracts";
import type { IntegrationAdapter, TenantContext } from "../packages/ai-business-director-core/src/ports";
import {
  IntegrationHub,
  type CredentialReference,
  IntegrationHubError,
  type CredentialMaterial,
  type IntegrationConnection,
  type IntegrationConnectionRepository,
  type IntegrationCredentialVault,
  type ProviderAdapterFactory,
} from "../packages/ai-business-director-integration-hub/src";

const tenantA = "tenant-a" as TenantId;
const integrationA = "integration-a" as IntegrationId;
const capability: IntegrationCapability = {
  key: "ads.campaign.read",
  mode: "read",
  description: "Read campaigns",
  requiresApproval: false,
  supportsIdempotency: true,
  supportsVerification: true,
};

const connection: IntegrationConnection = {
  tenantId: tenantA,
  integrationId: integrationA,
  provider: "demo-ads",
  status: "connected",
  grantedScopes: ["campaigns.read"],
  requiredScopes: ["campaigns.read"],
  credentialReferences: ["vault://tenant-a/integration-a/token" as CredentialReference],
  capabilities: [capability],
  version: 1,
};

const context: TenantContext = {
  tenantId: tenantA,
  actor: { type: "owner", id: "owner-a" },
  correlationId: "corr-a",
  now: "2026-12-23T12:00:00.000Z",
};

function adapter(provider = "demo-ads"): IntegrationAdapter {
  return {
    provider,
    capabilities: ["ads.campaign.read"],
    healthCheck: vi.fn(async () => "healthy" as const),
    execute: vi.fn(async () => ({ safeSummary: "ok" })),
    verify: vi.fn(async () => ({ verified: true })),
  };
}

function fixture(overrides?: {
  connection?: IntegrationConnection | null;
  credentials?: IntegrationCredentialVault;
  factory?: ProviderAdapterFactory;
}) {
  const connections: IntegrationConnectionRepository = {
    get: vi.fn(async () => overrides?.connection === undefined ? connection : overrides.connection),
  };
  const credentials: IntegrationCredentialVault = overrides?.credentials ?? {
    withCredentials: vi.fn(async (_ctx, _integration, callback) =>
      callback({ values: { access_token: "ephemeral-secret" } } satisfies CredentialMaterial)),
  };
  const instance = adapter();
  const factory: ProviderAdapterFactory = overrides?.factory ?? {
    provider: "demo-ads",
    version: "1.0.0",
    capabilities: ["ads.campaign.read"],
    create: vi.fn(() => instance),
  };
  return { hub: new IntegrationHub({ connections, credentials, factories: [factory] }), connections, credentials, factory, instance };
}

describe("IntegrationHub", () => {
  it("resolves a tenant-bound adapter with required scopes", async () => {
    const f = fixture();
    const resolved = await f.hub.resolve(context, integrationA, "ads.campaign.read");
    expect(resolved.connection.tenantId).toBe(tenantA);
    expect(resolved.adapter.provider).toBe("demo-ads");
    expect(f.credentials.withCredentials).not.toHaveBeenCalled();
    await resolved.adapter.healthCheck(tenantA, integrationA);
    expect(f.credentials.withCredentials).toHaveBeenCalledOnce();
  });

  it("fails closed when the connection is missing", async () => {
    const f = fixture({ connection: null });
    await expect(f.hub.resolve(context, integrationA, "ads.campaign.read"))
      .rejects.toMatchObject({ code: "connection_not_found" });
  });

  it("rejects a connection belonging to another tenant", async () => {
    const f = fixture({ connection: { ...connection, tenantId: "tenant-b" as TenantId } });
    await expect(f.hub.resolve(context, integrationA, "ads.campaign.read"))
      .rejects.toMatchObject({ code: "tenant_mismatch" });
  });

  it("rejects missing provider scopes before resolving credentials", async () => {
    const f = fixture({ connection: { ...connection, grantedScopes: [] } });
    await expect(f.hub.resolve(context, integrationA, "ads.campaign.read"))
      .rejects.toMatchObject({ code: "scope_mismatch" });
    expect(f.credentials.withCredentials).not.toHaveBeenCalled();
  });

  it("rejects a capability not granted by the connection", async () => {
    const f = fixture();
    await expect(f.hub.resolve(context, integrationA, "ads.campaign.write"))
      .rejects.toMatchObject({ code: "capability_mismatch" });
  });

  it("does not expose credential resolution errors or secret values", async () => {
    const vault: IntegrationCredentialVault = {
      withCredentials: vi.fn(async () => { throw new Error("access_token=secret-value"); }),
    };
    const f = fixture({ credentials: vault });
    try {
      const resolved = await f.hub.resolve(context, integrationA, "ads.campaign.read");
      await resolved.adapter.healthCheck(tenantA, integrationA);
      throw new Error("Expected credential resolution to fail.");
    } catch (error) {
      expect(error).toBeInstanceOf(IntegrationHubError);
      expect((error as Error).message).not.toContain("secret-value");
    }
  });

  it("rejects duplicate provider factory registrations", () => {
    const f = fixture();
    expect(() => new IntegrationHub({
      connections: f.connections,
      credentials: f.credentials,
      factories: [f.factory, f.factory],
    })).toThrow(/unique/);
  });
});
