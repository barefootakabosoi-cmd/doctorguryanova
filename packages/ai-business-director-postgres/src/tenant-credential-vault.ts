import type { TenantContext } from "../../ai-business-director-core/src/ports";
import type { TenantId, IntegrationId } from "../../ai-business-director-core/src/contracts";
import { AesGcmCredentialVault } from "../../ai-business-director-integration-lifecycle/src/credential-vault";
import type { OAuthClientCredentials } from "../../ai-business-director-integration-lifecycle/src/credential-vault";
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

  async withApiKey<T>(
    input: {
      tenantId: TenantId; integrationId: IntegrationId; provider: string;
      callback: (apiKey: string) => Promise<T>;
    },
    onStage?: (stage: "credential_envelope_read" | "credential_decrypt" | "provider_api_check") => void,
  ): Promise<T> {
    this.assertTenant(input.tenantId);
    return this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) =>
      new AesGcmCredentialVault(store, this.keyConfiguration).withApiKey(input, onStage));
  }

  async storeOAuthClientCredentials(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string; credentials: OAuthClientCredentials;
  }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async store => {
      await new AesGcmCredentialVault(store, this.keyConfiguration).storeOAuthClientCredentials(input);
    });
  }

  async withOAuthClientCredentials<T>(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
    callback: (credentials: OAuthClientCredentials) => Promise<T>;
  }): Promise<T> {
    this.assertTenant(input.tenantId);
    return this.unitOfWork.run(this.context, async store =>
      new AesGcmCredentialVault(store, this.keyConfiguration).withOAuthClientCredentials(input));
  }

  async deleteOAuthClientCredentials(input: {
    tenantId: TenantId; integrationId: IntegrationId; provider: string;
  }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async store => {
      await new AesGcmCredentialVault(store, this.keyConfiguration).deleteOAuthClientCredentials(input);
    });
  }

  async deleteApiKey(input: { tenantId: TenantId; integrationId: IntegrationId; provider: string }): Promise<void> {
    this.assertTenant(input.tenantId);
    await this.unitOfWork.run(this.context, async (store: CredentialEnvelopeStore) => {
      await new AesGcmCredentialVault(store, this.keyConfiguration).deleteApiKey(input);
    });
  }
}
