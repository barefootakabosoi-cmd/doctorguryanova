import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import {
  PostgresCredentialWriterUnitOfWork,
  PostgresTenantCredentialVault,
  PostgresTenantMembershipAuthorizer,
  PostgresTenantUnitOfWork,
  createPostgresTenantRepositoryFactory,
} from "../../../packages/ai-business-director-postgres/src";
import { getBusinessDirectorOwnerIdentity } from "./owner-identity";
import {
  getBusinessDirectorCredentialWriterPool,
  getBusinessDirectorRuntimePool,
} from "./database";
import type { SearchProviderCredentialAccess } from "../marketing/search-provider-access";
import { resolveYandexMetrikaConfig } from "../marketing/metrika-config";

const supportedProviders = new Set(["google-search-console", "yandex-webmaster", "yandex-metrika", "yandex-direct"]);

function encryptionConfiguration() {
  const keyId = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim();
  const keyBase64 = process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!keyId || !keyBase64 ||
      !/^[a-zA-Z0-9._-]{1,64}$/.test(keyId) ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(keyBase64)) {
    throw new Error("CREDENTIAL_VAULT_NOT_CONFIGURED");
  }
  let bytes = 0;
  try { bytes = atob(keyBase64).length; } catch { bytes = 0; }
  if (bytes !== 32) throw new Error("CREDENTIAL_ENCRYPTION_KEY_INVALID");
  return { keyId, keyBase64 };
}

/**
 * Resolves the authenticated owner's tenant once, then exposes only callback-based
 * credential access. Plaintext provider credentials never leave the callback.
 */
export async function getSearchProviderCredentialAccess(
  request: NextRequest,
): Promise<SearchProviderCredentialAccess> {
  const owner = getBusinessDirectorOwnerIdentity(request);
  if (!owner) throw new Error("BUSINESS_DIRECTOR_OWNER_IDENTITY_REQUIRED");

  const correlationId = request.headers.get("x-correlation-id")?.slice(0, 120) || randomUUID();
  const runtimePool = getBusinessDirectorRuntimePool();
  const runtimeMembership = new PostgresTenantMembershipAuthorizer(runtimePool, owner.subject);
  const context = await runtimeMembership.resolveContext(correlationId);
  const readUnitOfWork = new PostgresTenantUnitOfWork(
    runtimePool,
    runtimeMembership,
    createPostgresTenantRepositoryFactory(),
  );
  const integrations = await readUnitOfWork.run(context, repositories => repositories.integrations.list(context));
  const credentialPool = getBusinessDirectorCredentialWriterPool();
  const credentialMembership = new PostgresTenantMembershipAuthorizer(credentialPool, owner.subject);
  const vault = new PostgresTenantCredentialVault(
    new PostgresCredentialWriterUnitOfWork(credentialPool, credentialMembership),
    context,
    encryptionConfiguration(),
  );

  function integrationFor(provider: string) {
    if (!supportedProviders.has(provider)) throw new Error("UNSUPPORTED_INTEGRATION_PROVIDER");
    const matches = integrations.filter(item => item.provider === provider);
    if (matches.length > 1) throw new Error("DUPLICATE_INTEGRATION_REGISTRATION");
    const integration = matches[0];
    return integration?.status === "connected" ? integration : null;
  }

  async function withProviderApiKey<T>(provider: string, callback: (token: string) => Promise<T>): Promise<T | null> {
    const integration = integrationFor(provider);
    if (!integration) return null;
    try {
      return await vault.withApiKey({
        tenantId: context.tenantId,
        integrationId: integration.id,
        provider,
        callback,
      });
    } catch (error) {
      if (error instanceof Error && error.message === "Provider credentials are not connected.") return null;
      throw error;
    }
  }

  return {
    tenantId: context.tenantId,
    withGoogleSearchConsole: async <T,>(callback: (credentials: import("../../../packages/ai-business-director-integration-lifecycle/src/credential-vault").OAuthClientCredentials) => Promise<T>) => {
      const integration = integrationFor("google-search-console");
      if (!integration) return null;
      try {
        return await vault.withOAuthClientCredentials({
          tenantId: context.tenantId,
          integrationId: integration.id,
          provider: "google-search-console",
          callback,
        });
      } catch (error) {
        if (error instanceof Error && error.message === "OAuth client credentials are not connected.") return null;
        throw error;
      }
    },
    withYandexWebmaster: <T,>(callback: (token: string) => Promise<T>) =>
      withProviderApiKey("yandex-webmaster", callback),
    withYandexMetrika: <T,>(callback: (config: import("../metrika-client").MetrikaConfig) => Promise<T>) =>
      withProviderApiKey("yandex-metrika", async token => {
        const config = await resolveYandexMetrikaConfig(token);
        return config ? callback(config) : null;
      }),
    withYandexDirect: <T,>(callback: (token: string) => Promise<T>) =>
      withProviderApiKey("yandex-direct", callback),
  };
}
