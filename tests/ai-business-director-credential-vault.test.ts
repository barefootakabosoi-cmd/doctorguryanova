import { describe, expect, it } from "vitest";
import {
  AesGcmCredentialVault,
  type CredentialEnvelopeStore,
  type EncryptedCredentialEnvelope,
} from "../packages/ai-business-director-integration-lifecycle/src";
import type { IntegrationId, TenantId } from "../packages/ai-business-director-core/src/contracts";

class MemoryEnvelopeStore implements CredentialEnvelopeStore {
  readonly rows = new Map<string, EncryptedCredentialEnvelope>();
  private key(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: string }) {
    return [input.tenantId, input.integrationId, input.provider, input.purpose].join("|");
  }
  async put(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key"; envelope: EncryptedCredentialEnvelope }) {
    this.rows.set(this.key(input), input.envelope);
  }
  async get(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key" }) {
    return this.rows.get(this.key(input)) ?? null;
  }
  async delete(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; purpose: "oauth_tokens" | "oauth_client_credentials" | "pkce_verifier" | "provider_api_key" }) {
    this.rows.delete(this.key(input));
  }
}

const tenantA = "tenant-a" as TenantId;
const tenantB = "tenant-b" as TenantId;
const integration = "integration-a" as IntegrationId;
const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));

describe("AES-GCM credential vault", () => {
  it("stores only ciphertext and round-trips tokens for the bound tenant", async () => {
    const store = new MemoryEnvelopeStore();
    const vault = new AesGcmCredentialVault(store, { keyId: "test-key-v1", keyBase64 });
    await vault.storeTokens({
      tenantId: tenantA, integrationId: integration, provider: "yandex-metrika",
      tokens: { accessToken: "secret-access-token", refreshToken: "secret-refresh-token", tokenType: "Bearer", grantedScopes: ["stats:read"] },
    });
    const envelope = await store.get({ tenantId: tenantA, integrationId: integration, provider: "yandex-metrika", purpose: "oauth_tokens" });
    expect(envelope).not.toBeNull();
    expect(JSON.stringify(envelope)).not.toContain("secret-access-token");
    await vault.withTokens({
      tenantId: tenantA, integrationId: integration, provider: "yandex-metrika",
      callback: async (tokens) => expect(tokens.accessToken).toBe("secret-access-token"),
    });
  });

  it("stores OAuth client credentials as a separate encrypted purpose", async () => {
    const store = new MemoryEnvelopeStore();
    const vault = new AesGcmCredentialVault(store, { keyId: "test-key-v1", keyBase64 });
    await vault.storeOAuthClientCredentials({
      tenantId: tenantA,
      integrationId: integration,
      provider: "google-search-console",
      credentials: {
        clientId: "oauth-client-id",
        clientSecret: "oauth-client-secret",
        refreshToken: "oauth-refresh-token",
        scopes: ["https://www.googleapis.com/auth/webmasters.readonly"],
      },
    });
    const envelope = await store.get({
      tenantId: tenantA, integrationId: integration,
      provider: "google-search-console", purpose: "oauth_client_credentials",
    });
    expect(envelope).not.toBeNull();
    expect(JSON.stringify(envelope)).not.toContain("oauth-client-secret");
    await vault.withOAuthClientCredentials({
      tenantId: tenantA,
      integrationId: integration,
      provider: "google-search-console",
      callback: async credentials => {
        expect(credentials.clientId).toBe("oauth-client-id");
        expect(credentials.clientSecret).toBe("oauth-client-secret");
        expect(credentials.refreshToken).toBe("oauth-refresh-token");
      },
    });
  });

  it("rejects cross-tenant reads and authenticated-data substitution", async () => {
    const store = new MemoryEnvelopeStore();
    const vault = new AesGcmCredentialVault(store, { keyId: "test-key-v1", keyBase64 });
    await vault.storeTokens({
      tenantId: tenantA, integrationId: integration, provider: "github",
      tokens: { accessToken: "secret", tokenType: "Bearer", grantedScopes: ["repo:read"] },
    });
    await expect(vault.withTokens({
      tenantId: tenantB, integrationId: integration, provider: "github",
      callback: async () => undefined,
    })).rejects.toThrow("not connected");
    const envelope = await store.get({ tenantId: tenantA, integrationId: integration, provider: "github", purpose: "oauth_tokens" });
    await store.put({ tenantId: tenantB, integrationId: integration, provider: "github", purpose: "oauth_tokens", envelope: envelope! });
    await expect(vault.withTokens({
      tenantId: tenantB, integrationId: integration, provider: "github",
      callback: async () => undefined,
    })).rejects.toThrow("decryption failed");
  });

  it("rejects an incorrect key identifier", async () => {
    const store = new MemoryEnvelopeStore();
    const vault = new AesGcmCredentialVault(store, { keyId: "test-key-v1", keyBase64 });
    await vault.storeTokens({
      tenantId: tenantA, integrationId: integration, provider: "telegram",
      tokens: { accessToken: "secret", tokenType: "Bearer", grantedScopes: [] },
    });
    const wrongKey = new AesGcmCredentialVault(store, { keyId: "test-key-v2", keyBase64 });
    await expect(wrongKey.withTokens({
      tenantId: tenantA, integrationId: integration, provider: "telegram",
      callback: async () => undefined,
    })).rejects.toThrow("Unsupported credential envelope");
  });
  it("reports envelope read, decryption, and provider check as separate safe stages", async () => {
    const store = new MemoryEnvelopeStore();
    const vault = new AesGcmCredentialVault(store, { keyId: "test-key-v1", keyBase64 });
    await vault.storeApiKey({ tenantId: tenantA, integrationId: integration, provider: "gigachat", apiKey: "test-api-key" });
    const stages: string[] = [];
    await vault.withApiKey({
      tenantId: tenantA,
      integrationId: integration,
      provider: "gigachat",
      callback: async apiKey => {
        expect(apiKey).toBe("test-api-key");
        return "verified";
      },
    }, stage => stages.push(stage));
    expect(stages).toEqual(["credential_envelope_read", "credential_decrypt", "provider_api_check"]);
  });

});
