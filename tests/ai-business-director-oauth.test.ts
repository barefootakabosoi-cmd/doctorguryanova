import { describe, expect, it } from "vitest";
import type { TenantId, IntegrationId } from "../packages/ai-business-director-core/src/contracts";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { IntegrationLifecycleRecord } from "../packages/ai-business-director-integration-lifecycle/src/lifecycle";
import {
  OAuthAuthorizationBroker, WebCryptoOAuthCrypto,
  type OAuthAuthorizationSession, type OAuthAuthorizationSessionStore,
  type OAuthSecretVault, type OAuthTokenSet,
} from "../packages/ai-business-director-integration-lifecycle/src/oauth";

const tenantId = "tenant-oauth" as TenantId;
const integrationId = "integration-oauth" as IntegrationId;
const now = "2026-12-24T01:00:00Z";
const owner: TenantContext = { tenantId, actor: { type: "owner", id: "owner-1" }, correlationId: "oauth-test", now };
const member: TenantContext = { ...owner, actor: { type: "member", id: "member-1" } };
const lifecycle: IntegrationLifecycleRecord = {
  tenantId, integrationId, provider: "test-provider", state: "authorization_pending",
  requestedCapabilities: ["test.read"], requestedScopes: ["read:account"],
  grantedScopes: ["read:account"], ownerApprovedAt: now, authorizationStartedAt: now,
  version: 2, updatedAt: now,
};
const config = {
  provider: "test-provider", authorizationEndpoint: "https://identity.example.test/authorize",
  clientId: "client-123", redirectUri: "https://app.example.test/oauth/callback",
  allowedRedirectUris: ["https://app.example.test/oauth/callback"],
  expectedIssuer: "https://identity.example.test",
};
class MemorySessions implements OAuthAuthorizationSessionStore {
  sessions = new Map<string, OAuthAuthorizationSession>();
  async create(session: OAuthAuthorizationSession) {
    if (this.sessions.has(session.stateHash)) throw new Error("duplicate state");
    this.sessions.set(session.stateHash, session);
  }
  async consume(input: { stateHash: string; provider: string; now: string }) {
    const session = this.sessions.get(input.stateHash);
    if (!session || session.provider !== input.provider || Date.parse(session.expiresAt) <= Date.parse(input.now)) return null;
    this.sessions.delete(input.stateHash);
    return session;
  }
}
class MemoryVault implements OAuthSecretVault {
  verifiers = new Map<string, string>();
  tokens: Array<{ tenantId: TenantId; integrationId: IntegrationId; provider: string; tokens: OAuthTokenSet }> = [];
  async storePkceVerifier(input: { tenantId: TenantId; integrationId: IntegrationId; verifier: string }) {
    const reference = "vault-ref-" + this.verifiers.size;
    this.verifiers.set(reference, input.verifier);
    return reference;
  }
  async withPkceVerifier<T>(reference: string, callback: (verifier: string) => Promise<T>) {
    const verifier = this.verifiers.get(reference);
    if (!verifier) throw new Error("missing verifier");
    return callback(verifier);
  }
  async deleteTemporary(reference: string) { this.verifiers.delete(reference); }
  async storeTokens(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; tokens: OAuthTokenSet }) {
    this.tokens.push(input);
  }
}
function setup(grantedScopes = ["read:account"]) {
  const sessions = new MemorySessions();
  const secrets = new MemoryVault();
  let randomCalls = 0;
  const broker = new OAuthAuthorizationBroker({
    sessions, secrets,
    crypto: {
      randomBase64Url: async (bytes) => bytes === 32 ? (++randomCalls === 1 ? "S".repeat(43) : "V".repeat(43)) : "",
      sha256Base64Url: async () => "H".repeat(43),
    },
    exchanger: {
      exchange: async ({ code, codeVerifier }) => {
        if (code !== "valid-code" || codeVerifier !== "V".repeat(43)) throw new Error("provider detail must not escape");
        return { accessToken: "secret-access-token", refreshToken: "secret-refresh-token", tokenType: "Bearer", grantedScopes, expiresAt: "2026-12-25T01:00:00Z" };
      },
    },
  });
  return { broker, sessions, secrets };
}

describe("OAuth authorization broker", () => {
  it("uses Web Crypto SHA-256 and high-entropy base64url random values", async () => {
    const crypto = new WebCryptoOAuthCrypto();
    expect(await crypto.sha256Base64Url("abc")).toBe("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0");
    const random = await crypto.randomBase64Url(32);
    expect(random).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("requires an authenticated owner and an approved lifecycle record", async () => {
    const { broker } = setup();
    await expect(broker.begin({ ctx: member, lifecycle, configuration: config })).rejects.toMatchObject({ code: "not_owner" });
    await expect(broker.begin({ ctx: owner, lifecycle: { ...lifecycle, state: "awaiting_owner_approval" }, configuration: config })).rejects.toMatchObject({ code: "lifecycle_not_approved" });
  });

  it("uses exact HTTPS redirect allow-list, state hash and PKCE S256", async () => {
    const { broker, sessions, secrets } = setup();
    await expect(broker.begin({ ctx: owner, lifecycle, configuration: { ...config, redirectUri: "https://evil.example/callback" } })).rejects.toMatchObject({ code: "invalid_configuration" });
    const start = await broker.begin({ ctx: owner, lifecycle, configuration: config });
    const url = new URL(start.authorizationUrl);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("S".repeat(43));
    expect(url.searchParams.get("code_challenge")).toBe("H".repeat(43));
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("scope")).toBe("read:account");
    expect([...sessions.sessions.values()][0].stateHash).not.toBe(url.searchParams.get("state"));
    expect([...sessions.sessions.values()][0].pkceVerifierReference).not.toContain("V".repeat(43));
    expect(secrets.verifiers.size).toBe(1);
  });

  it("exchanges a single-use callback, stores tokens in the tenant vault and erases PKCE verifier", async () => {
    const { broker, secrets } = setup();
    await broker.begin({ ctx: owner, lifecycle, configuration: config });
    const grant = await broker.complete({ provider: config.provider, state: "S".repeat(43), code: "valid-code", issuer: config.expectedIssuer, now, configuration: config });
    expect(grant).toMatchObject({ tenantId, integrationId, provider: config.provider, grantedScopes: ["read:account"], credentialExpiresAt: "2026-12-25T01:00:00Z" });
    expect(secrets.tokens).toHaveLength(1);
    expect(secrets.tokens[0]).toMatchObject({ tenantId, integrationId, provider: config.provider });
    expect(secrets.verifiers.size).toBe(0);
    await expect(broker.complete({ provider: config.provider, state: "S".repeat(43), code: "valid-code", issuer: config.expectedIssuer, now, configuration: config })).rejects.toMatchObject({ code: "invalid_state" });
  });

  it("rejects issuer substitution and does not expose provider exchange errors", async () => {
    const { broker } = setup();
    await broker.begin({ ctx: owner, lifecycle, configuration: config });
    await expect(broker.complete({ provider: config.provider, state: "S".repeat(43), code: "valid-code", issuer: "https://attacker.example", now, configuration: config })).rejects.toMatchObject({ code: "callback_mismatch" });
    await expect(broker.complete({ provider: config.provider, state: "S".repeat(43), code: "wrong-code", issuer: config.expectedIssuer, now, configuration: config })).rejects.toMatchObject({ code: "invalid_token_response" });
  });

  it("never stores tokens when the provider grants extra, missing or duplicate scopes", async () => {
    for (const scopes of [["read:account", "write:account"], [], ["read:account", "read:account"]]) {
      const { broker, secrets } = setup(scopes);
      await broker.begin({ ctx: owner, lifecycle, configuration: config });
      await expect(broker.complete({ provider: config.provider, state: "S".repeat(43), code: "valid-code", issuer: config.expectedIssuer, now, configuration: config })).rejects.toMatchObject({ code: "scope_mismatch" });
      expect(secrets.tokens).toHaveLength(0);
    }
  });

  it("binds the callback to the original client configuration", async () => {
    const { broker, secrets } = setup();
    await broker.begin({ ctx: owner, lifecycle, configuration: config });
    await expect(broker.complete({ provider: config.provider, state: "S".repeat(43), code: "valid-code", issuer: config.expectedIssuer, now, configuration: { ...config, clientId: "different-client" } })).rejects.toMatchObject({ code: "invalid_state" });
    expect(secrets.tokens).toHaveLength(0);
  });
});
