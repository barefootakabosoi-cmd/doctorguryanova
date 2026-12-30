import { describe, expect, it } from "vitest";
import type { TenantContext } from "../packages/ai-business-director-core/src/ports";
import type { IntegrationId, TenantId } from "../packages/ai-business-director-core/src/contracts";
import { PostgresTenantCredentialVault } from "../packages/ai-business-director-postgres/src/tenant-credential-vault";
import { PostgresCredentialWriterUnitOfWork } from "../packages/ai-business-director-postgres/src/credential-writer-unit-of-work";
import { validateCredentialEnvelope } from "../packages/ai-business-director-integration-lifecycle/src/credential-envelope-contract";
import type { SqlConnection, SqlPool, TenantMembershipAuthorizer, SqlQueryResult } from "../packages/ai-business-director-postgres/src/sql";

type EnvelopeRow = { tenant_id: string; integration_id: string; provider: string; purpose: string; envelope: unknown; expires_at: unknown };
class VaultTestConnection implements SqlConnection {
  tenantId: string | null = null;
  transactionOpen = false;
  readonly rows = new Map<string, EnvelopeRow>();
  readonly statements: string[] = [];
  private transactionSnapshot: Map<string, EnvelopeRow> | null = null;
  released = false;

  async query<Row = Record<string, unknown>>(sql: string, values: readonly unknown[] = []): Promise<SqlQueryResult<Row>> {
    const normalized = sql.replace(/\\s+/g, " ").trim();
    this.statements.push(normalized);
    if (normalized === "BEGIN") { this.transactionOpen = true; this.transactionSnapshot = new Map(this.rows); return { rows: [], rowCount: null }; }
    if (normalized === "COMMIT") { this.transactionOpen = false; this.transactionSnapshot = null; return { rows: [], rowCount: null }; }
    if (normalized === "ROLLBACK") { this.transactionOpen = false; if (this.transactionSnapshot) { this.rows.clear(); for (const [key, value] of this.transactionSnapshot) this.rows.set(key, value); } this.transactionSnapshot = null; return { rows: [], rowCount: null }; }
    if (normalized.startsWith("SELECT set_config('app.tenant_id'")) {
      this.tenantId = String(values[0]);
      return { rows: [{ set_config: this.tenantId } as Row], rowCount: 1 };
    }
    if (!this.transactionOpen || !this.tenantId) throw new Error("tenant_transaction_required");
    if (normalized.startsWith("SELECT") && normalized.includes("jsonb_typeof($1::jsonb)")) {
      const envelope = JSON.parse(String(values[0])) as Record<string, unknown>;
      const has = (name: string) => Object.prototype.hasOwnProperty.call(envelope, name);
      const rows = [{
        object_ok: !!envelope && typeof envelope === "object" && !Array.isArray(envelope),
        required_fields_ok: ["version", "algorithm", "aadVersion", "keyId", "iv", "ciphertext"].every(has),
        version_ok: String(envelope.version) === "1",
        algorithm_ok: envelope.algorithm === "A256GCM",
        aad_version_ok: String(envelope.aadVersion) === "1",
        iv_length_ok: typeof envelope.iv === "string" && envelope.iv.length >= 16 && envelope.iv.length <= 32,
        ciphertext_length_ok: typeof envelope.ciphertext === "string" && envelope.ciphertext.length >= 24 && envelope.ciphertext.length <= 90000,
        key_id_length_ok: typeof envelope.keyId === "string" && envelope.keyId.length >= 1 && envelope.keyId.length <= 64,
      } as Row];
      return { rows: rows as Row[], rowCount: 1 };
    }
    if (normalized.startsWith("INSERT INTO ai_business_director.integration_credential_envelopes")) {
      const [tenantId, integrationId, provider, purpose, rawEnvelope, expiresAt] = values as unknown as string[];
      if (tenantId !== this.tenantId) throw new Error("row_level_security_violation");
      const key = [tenantId, integrationId, provider, purpose].join("|");
      this.rows.set(key, { tenant_id: tenantId, integration_id: integrationId, provider, purpose, envelope: JSON.parse(rawEnvelope), expires_at: expiresAt ?? null });
      return { rows: [], rowCount: 1 };
    }
    if (normalized.startsWith("SELECT envelope FROM ai_business_director.integration_credential_envelopes")) {
      const [tenantId, integrationId, provider, purpose] = values as unknown as string[];
      if (tenantId !== this.tenantId) throw new Error("row_level_security_violation");
      const row = this.rows.get([tenantId, integrationId, provider, purpose].join("|"));
      return { rows: row ? [{ envelope: row.envelope } as Row] : [], rowCount: row ? 1 : 0 };
    }
    if (normalized.startsWith("DELETE FROM ai_business_director.integration_credential_envelopes")) {
      const [tenantId, integrationId, provider, purpose] = values as unknown as string[];
      if (tenantId !== this.tenantId) throw new Error("row_level_security_violation");
      const deleted = this.rows.delete([tenantId, integrationId, provider, purpose].join("|"));
      return { rows: [], rowCount: deleted ? 1 : 0 };
    }
    throw new Error("unexpected_test_sql");
  }

  release(): void { this.released = true; }
}
class VaultTestPool implements SqlPool {
  readonly connection = new VaultTestConnection();
  async connect(): Promise<SqlConnection> { return this.connection; }
}
class VaultTestMembership implements TenantMembershipAuthorizer<TenantContext> {
  checks = 0;
  async assertActiveMembership(context: TenantContext): Promise<void> {
    this.checks += 1;
    if (context.actor.type !== "owner") throw new Error("active_owner_required");
  }
  async assertActiveMembershipInTransaction(context: TenantContext, connection: SqlConnection): Promise<void> {
    this.checks += 1;
    if (context.actor.type !== "owner" || (connection as VaultTestConnection).tenantId !== context.tenantId) {
      throw new Error("active_owner_required");
    }
  }
}

const tenantId = "11111111-1111-4111-8111-111111111111" as TenantId;
const otherTenantId = "22222222-2222-4222-8222-222222222222" as TenantId;
const integrationId = "33333333-3333-4333-8333-333333333333" as IntegrationId;
const context: TenantContext = { tenantId, actor: { type: "owner", id: "owner-1" }, correlationId: "test-correlation", now: "2026-12-28T00:00:00.000Z" };
const keyBase64 = btoa(String.fromCharCode(...new Uint8Array(32).fill(11)));

describe("Postgres tenant credential vault boundary", () => {
  it("enforces the canonical AES-256-GCM envelope contract, including the 96-bit IV", () => {
    const valid = {
      version: 1, algorithm: "A256GCM", aadVersion: 1,
      keyId: "test-kek-v1", iv: "AAAAAAAAAAAAAAAA",
      ciphertext: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    };
    expect(validateCredentialEnvelope(valid)).toEqual([]);
    expect(validateCredentialEnvelope({ ...valid, iv: "AAAAAAAAAAAA" })).toContain("iv_length");
    expect(validateCredentialEnvelope({ ...valid, ciphertext: "not-base64!" })).toContain("ciphertext_base64");
    expect(validateCredentialEnvelope({ ...valid, keyId: "" })).toContain("keyId_format");
  });

  it("encrypts, reads only inside callback, and revokes an API key in tenant-scoped transactions", async () => {
    const pool = new VaultTestPool();
    const membership = new VaultTestMembership();
    const uow = new PostgresCredentialWriterUnitOfWork(pool, membership);
    const vault = new PostgresTenantCredentialVault(uow, context, { keyId: "test-kek-v1", keyBase64 });
    await vault.storeApiKey({ tenantId, integrationId, provider: "openai-compatible", apiKey: "provider-secret-value" });

    const stored = [...pool.connection.rows.values()][0];
    expect(stored).toBeDefined();
    expect(JSON.stringify(stored.envelope)).not.toContain("provider-secret-value");

    const result = await vault.withApiKey({
      tenantId, integrationId, provider: "openai-compatible",
      callback: async (apiKey) => ({ suffix: apiKey.slice(-5) }),
    });
    expect(result).toEqual({ suffix: "value" });
    expect(membership.checks).toBe(2);
    expect(pool.connection.statements.filter((statement) => statement === "BEGIN")).toHaveLength(2);
    expect(pool.connection.statements.filter((statement) => statement === "COMMIT")).toHaveLength(2);

    await vault.deleteApiKey({ tenantId, integrationId, provider: "openai-compatible" });
    expect(pool.connection.rows.size).toBe(0);
    expect(membership.checks).toBe(3);
  });

  it("uses one transaction-bound connection for composite saves and rolls back envelope writes on failure", async () => {
    const pool = new VaultTestPool();
    const membership = new VaultTestMembership();
    const uow = new PostgresCredentialWriterUnitOfWork(pool, membership);

    await expect(uow.run(context, async (store, connection) => {
      expect(connection).toBe(pool.connection);
      await store.put({
        tenantId, integrationId, provider: "gigachat", purpose: "provider_api_key",
        envelope: {
          version: 1, algorithm: "A256GCM", aadVersion: 1,
          keyId: "test-kek-v1", iv: "AAAAAAAAAAAAAAAA",
          ciphertext: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
        },
      });
      throw new Error("simulated_audit_failure");
    })).rejects.toThrow("simulated_audit_failure");

    expect(pool.connection.statements).toContain("ROLLBACK");
    expect(pool.connection.statements).not.toContain("COMMIT");
    expect(pool.connection.rows.size).toBe(0);
  });

  it("rejects cross-tenant requests and non-owner contexts before touching the vault", async () => {
    const pool = new VaultTestPool();
    const membership = new VaultTestMembership();
    const uow = new PostgresCredentialWriterUnitOfWork(pool, membership);
    const vault = new PostgresTenantCredentialVault(uow, context, { keyId: "test-kek-v1", keyBase64 });
    await expect(vault.storeApiKey({
      tenantId: otherTenantId, integrationId, provider: "openai-compatible", apiKey: "must-not-store",
    })).rejects.toThrow("credential_vault_tenant_authorization_failed");
    const memberContext = { ...context, actor: { type: "member" as const, id: "member-1" } };
    const memberVault = new PostgresTenantCredentialVault(uow, memberContext, { keyId: "test-kek-v1", keyBase64 });
    await expect(memberVault.storeApiKey({
      tenantId, integrationId, provider: "openai-compatible", apiKey: "must-not-store",
    })).rejects.toThrow("credential_vault_tenant_authorization_failed");
    expect(pool.connection.statements).toHaveLength(0);
    expect(pool.connection.rows.size).toBe(0);
  });

  it("stores generic integration bundles and OAuth token sets encrypted under the tenant vault", async () => {
    const pool = new VaultTestPool();
    const membership = new VaultTestMembership();
    const vault = new PostgresTenantCredentialVault(
      new PostgresCredentialWriterUnitOfWork(pool, membership),
      context,
      { keyId: "test-kek-v1", keyBase64 },
    );

    await vault.storeCredentialBundle({
      tenantId, integrationId, provider: "google_search_console",
      credentials: {
        clientId: "google-client-id",
        clientSecret: "google-client-secret",
        refreshToken: "google-refresh-token",
        propertyUrl: "https://example.com/",
      },
    });
    const encryptedBundle = [...pool.connection.rows.values()][0];
    expect(JSON.stringify(encryptedBundle.envelope)).not.toContain("google-client-secret");
    const bundle = await vault.withCredentialBundle({
      tenantId, integrationId, provider: "google_search_console",
      callback: async credentials => ({ clientId: credentials.clientId, propertyUrl: credentials.propertyUrl }),
    });
    expect(bundle).toEqual({ clientId: "google-client-id", propertyUrl: "https://example.com/" });

    await vault.storeTokens({
      tenantId, integrationId, provider: "yandex_webmaster",
      tokens: {
        accessToken: "yandex-access-token",
        tokenType: "OAuth",
        grantedScopes: ["webmaster:hostinfo", "webmaster:verify"],
      },
    });
    const tokens = await vault.withTokens({
      tenantId, integrationId, provider: "yandex_webmaster",
      callback: async value => ({ tokenType: value.tokenType, scopes: value.grantedScopes }),
    });
    expect(tokens).toEqual({ tokenType: "OAuth", scopes: ["webmaster:hostinfo", "webmaster:verify"] });
    expect([...pool.connection.rows.values()].every(row => !JSON.stringify(row.envelope).includes("yandex-access-token"))).toBe(true);

    await vault.deleteCredentialBundle({ tenantId, integrationId, provider: "google_search_console" });
    await vault.deleteTokens({ tenantId, integrationId, provider: "yandex_webmaster" });
    expect(pool.connection.rows.size).toBe(0);
  });

  it("rejects malformed credential bundles before persistence", async () => {
    const pool = new VaultTestPool();
    const membership = new VaultTestMembership();
    const vault = new PostgresTenantCredentialVault(
      new PostgresCredentialWriterUnitOfWork(pool, membership),
      context,
      { keyId: "test-kek-v1", keyBase64 },
    );
    await expect(vault.storeCredentialBundle({
      tenantId, integrationId, provider: "yandex_direct",
      credentials: { accessToken: "token", "bad field": "value" },
    })).rejects.toThrow("credential_bundle_invalid");
    expect(pool.connection.rows.size).toBe(0);
  });

});
