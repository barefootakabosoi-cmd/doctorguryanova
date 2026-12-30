import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantId, IntegrationId } from "../../ai-business-director-core/src/contracts";
import { AesGcmCredentialVault } from "../../ai-business-director-integration-lifecycle/src/credential-vault";
import type { CredentialEnvelopeStore } from "../../ai-business-director-integration-lifecycle/src/credential-vault";
import type { PostgresCredentialWriterUnitOfWork } from "./credential-writer-unit-of-work";

/**
 * Server-side adapter that binds vault operations to an authenticated owner
 * context and the dedicated credential-writer pool. The tenant ID is never
 * accepted from a browser request and every read/write runs in a fresh RLS UoW.
 */
export class PostgresTenantCredentialVault {
  constructor(
    private readonly unitOfWork: PostgresCredentialWriterUnitOfWork,
    private readonly context: TenantContext,
    private readonly keyConfiguration: { keyId: string; keyBase64: string },
  ) {}

  private assertTenant(tenantId: TenantId): void {
    if (tenantId !== this.context.tenantId || this.context.actor.type !== "owner") {
      throw new Error("credential_vault_tenant_authorization_failed");
    }
  }

  async storeApiKey(
    input: { tenantId: TenantId; integrationId: IntegrationId; provider: string; apiKey: string },
    onStage?: (stage: "credential_vault_membership" | "credential_encrypt" | "credential_envelope_write") => void,
  ): Promise<void> {
    onStage?.("credential_vault_membership");
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) => {
      await new AesGcmCredentialVault(store, this.keyConfiguration).storeApiKey(input, onStage);
    });
  }

  async withApiKey<T>(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
    callback: (apiKey: string) => Promise<T>;
  }): Promise<T> {
    this.assertTenant(input.tenantId);
    return this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).withApiKey(input));
  }

  async deleteApiKey(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) => {
      await new AesGcmCredentialVault(store, this.keyConfiguration).deleteApiKey(input);
    });
  }

  /**
   * Store a provider-specific credential bundle (API token, OAuth client
   * credentials, account/counter identifiers) as one encrypted envelope.
   * The bundle is serialized only on the server and never returned to callers.
   */
  async storeCredentialBundle(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    credentials: Record<string, string>;
  }): Promise<void> {
    this.assertTenant(input.tenantId);
    const entries = Object.entries(input.credentials);
    if (entries.length === 0 || entries.length > 20 ||
        entries.some(([key, value]) =>
          !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) ||
          typeof value !== "string" || !value.trim() || value.length > 32_768
        )) {
      throw new Error("credential_bundle_invalid");
    }
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).storeApiKey({
        tenantId: input.tenantId,
        integrationId: input.integrationId,
        provider: input.provider,
        apiKey: JSON.stringify(input.credentials),
      }));
  }

  /** Decrypt a credential bundle only inside a short-lived server callback. */
  async withCredentialBundle<T>(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    callback: (credentials: Readonly<Record<string, string>>) => Promise<T>;
  }): Promise<T> {
    this.assertTenant(input.tenantId);
    return this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).withApiKey({
        tenantId: input.tenantId,
        integrationId: input.integrationId,
        provider: input.provider,
        callback: async (serialized) => {
          let parsed: unknown;
          try { parsed = JSON.parse(serialized); } catch { throw new Error("credential_bundle_corrupt"); }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) ||
              Object.values(parsed).some(value => typeof value !== "string")) {
            throw new Error("credential_bundle_corrupt");
          }
          return input.callback(parsed as Record<string, string>);
        },
      }));
  }

  async deleteCredentialBundle(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
  }): Promise<void> {
    await this.deleteApiKey(input);
  }

  /** OAuth token lifecycle uses the same tenant-bound envelope store. */
  async storeTokens(input: {
    tenantId: TenantId;
    integrationId: IntegrationId;
    provider: string;
    tokens: import("../../ai-business-director-integration-lifecycle/src/oauth").OAuthTokenSet;
  }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).storeTokens(input));
  }

  async withTokens<T>(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
    callback: (tokens: import("../../ai-business-director-integration-lifecycle/src/oauth").OAuthTokenSet) => Promise<T>;
  }): Promise<T> {
    this.assertTenant(input.tenantId);
    return this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).withTokens(input));
  }

  async deleteTokens(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
  }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      store.delete({ ...input, purpose: "oauth_tokens" }));
  }

}
