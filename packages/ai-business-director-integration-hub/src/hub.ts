import type { IntegrationId } from "../../ai-business-director-core/src/contracts";
import type { TenantContext } from "../../ai-business-director-core/src/ports";
import {
  IntegrationHubError,
  type IntegrationConnectionRepository,
  type IntegrationCredentialVault,
  type ProviderAdapterFactory,
  type ProviderRuntimeContext,
  type ResolvedIntegration,
} from "./contracts";

export interface IntegrationHubDependencies {
  connections: IntegrationConnectionRepository;
  credentials: IntegrationCredentialVault;
  factories: readonly ProviderAdapterFactory[];
}

/**
 * Resolves an adapter per tenant + integration invocation. Factories are
 * process-wide definitions; credential-bearing adapter instances are never
 * cached globally, preventing one tenant's credentials from leaking to another.
 */
export class IntegrationHub {
  private readonly factories = new Map<string, ProviderAdapterFactory>();

  constructor(private readonly dependencies: IntegrationHubDependencies) {
    for (const factory of dependencies.factories) {
      if (!factory.provider.trim() || this.factories.has(factory.provider)) {
        throw new Error("Provider factories must have unique, non-empty provider identifiers.");
      }
      this.factories.set(factory.provider, factory);
    }
  }

  async resolve(
    ctx: TenantContext,
    integrationId: IntegrationId,
    requiredCapability: string,
  ): Promise<ResolvedIntegration> {
    const connection = await this.dependencies.connections.get(ctx, integrationId);
    if (!connection) throw new IntegrationHubError("connection_not_found", "Integration connection was not found.");
    if (connection.tenantId !== ctx.tenantId || connection.integrationId !== integrationId) {
      throw new IntegrationHubError("tenant_mismatch", "Integration connection is outside the active tenant.");
    }
    if (connection.status !== "connected") {
      throw new IntegrationHubError("connection_not_ready", "Integration must be connected before use.");
    }

    const missingScopes = connection.requiredScopes.filter((scope) => !connection.grantedScopes.includes(scope));
    if (missingScopes.length > 0) {
      throw new IntegrationHubError("scope_mismatch", "Provider authorization is missing required scopes.");
    }

    const capability = connection.capabilities.find((item) => item.key === requiredCapability);
    if (!capability) {
      throw new IntegrationHubError("capability_mismatch", "Integration does not grant the requested capability.");
    }

    const factory = this.factories.get(connection.provider);
    if (!factory) throw new IntegrationHubError("provider_not_registered", "No provider factory is registered.");

    if (!factory.capabilities.includes(requiredCapability)) {
      throw new IntegrationHubError("capability_mismatch", "Provider implementation does not support the requested capability.");
    }

    const runtimeContext: ProviderRuntimeContext = {
      tenantId: ctx.tenantId,
      integrationId,
      provider: connection.provider,
      grantedScopes: [...connection.grantedScopes],
    };

    try {
      const adapter = await this.dependencies.credentials.withCredentials(ctx, connection, async (credentials) => {
        return factory.create(runtimeContext, credentials);
      });
      if (adapter.provider !== connection.provider || !adapter.capabilities.includes(requiredCapability)) {
        throw new IntegrationHubError("capability_mismatch", "Created adapter does not match the registered provider capability.");
      }
      return { connection, adapter };
    } catch (error) {
      if (error instanceof IntegrationHubError) throw error;
      throw new IntegrationHubError("credential_unavailable", "Provider credentials could not be resolved safely.");
    }
  }
}
