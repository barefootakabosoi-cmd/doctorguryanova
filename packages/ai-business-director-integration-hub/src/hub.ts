import type { IntegrationId } from "../../ai-business-director-core/src/contracts";
import type {
  AdapterExecutionRequest,
  AdapterExecutionResult,
  AdapterVerificationResult,
  IntegrationAdapter,
  TenantContext,
} from "../../ai-business-director-core/src/ports";
import {
  IntegrationHubError,
  type IntegrationConnection,
  type IntegrationConnectionRepository,
  type IntegrationCredentialVault,
  type ProviderAdapterFactory,
  type ProviderRuntimeContext,
} from "./contracts";

export interface IntegrationHubDependencies {
  connections: IntegrationConnectionRepository;
  credentials: IntegrationCredentialVault;
  factories: readonly ProviderAdapterFactory[];
}

/**
 * The returned adapter is a credential-free proxy. A provider adapter is
 * created and invoked only inside the vault callback for each operation;
 * credential-bearing instances never escape that callback or get cached.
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
  ): Promise<{ connection: IntegrationConnection; adapter: IntegrationAdapter }> {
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

    if (!connection.capabilities.some((item) => item.key === requiredCapability)) {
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

    const withProvider = async <T>(operation: (provider: IntegrationAdapter) => Promise<T>): Promise<T> => {
      try {
        return await this.dependencies.credentials.withCredentials(ctx, connection, async (credentials) => {
          const provider = factory.create(runtimeContext, credentials);
          if (provider.provider !== connection.provider || !provider.capabilities.includes(requiredCapability)) {
            throw new IntegrationHubError("capability_mismatch", "Created adapter does not match the registered provider capability.");
          }
          return operation(provider);
        });
      } catch (error) {
        if (error instanceof IntegrationHubError) throw error;
        throw new IntegrationHubError("credential_unavailable", "Provider credentials could not be resolved safely.");
      }
    };

    const adapter: IntegrationAdapter = {
      provider: connection.provider,
      capabilities: [...factory.capabilities],
      healthCheck: (tenantId, requestedIntegrationId) => {
        if (tenantId !== ctx.tenantId || requestedIntegrationId !== integrationId) {
          throw new IntegrationHubError("tenant_mismatch", "Adapter invocation is outside its bound tenant or integration.");
        }
        return withProvider((provider) => provider.healthCheck(tenantId, requestedIntegrationId));
      },
      execute: (request: AdapterExecutionRequest): Promise<AdapterExecutionResult> => {
        if (request.tenantId !== ctx.tenantId) {
          throw new IntegrationHubError("tenant_mismatch", "Adapter execution is outside its bound tenant.");
        }
        if (request.action.integrationId !== integrationId || request.action.capability !== requiredCapability) {
          throw new IntegrationHubError("capability_mismatch", "Adapter execution is outside its bound integration capability.");
        }
        return withProvider((provider) => provider.execute(request));
      },
      verify: (request: AdapterExecutionRequest, result: AdapterExecutionResult): Promise<AdapterVerificationResult> => {
        if (request.tenantId !== ctx.tenantId || request.action.integrationId !== integrationId || request.action.capability !== requiredCapability) {
          throw new IntegrationHubError("tenant_mismatch", "Adapter verification is outside its bound tenant or integration capability.");
        }
        return withProvider((provider) => provider.verify(request, result));
      },
    };

    return { connection, adapter };
  }
}
