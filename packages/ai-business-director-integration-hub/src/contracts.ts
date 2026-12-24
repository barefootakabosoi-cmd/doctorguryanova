import type { IntegrationAdapter, TenantContext } from "../../ai-business-director-core/src/ports";
import type { IntegrationCapability, IntegrationId, TenantId } from "../../ai-business-director-core/src/contracts";

/** Opaque reference only. Secret values must never be persisted in integration metadata. */
export type CredentialReference = string & { readonly __brand: "CredentialReference" };

export interface IntegrationConnection {
  tenantId: TenantId;
  integrationId: IntegrationId;
  provider: string;
  status: "connected" | "degraded" | "disconnected" | "reauthorization_required";
  grantedScopes: readonly string[];
  requiredScopes: readonly string[];
  credentialReferences: readonly CredentialReference[];
  capabilities: readonly IntegrationCapability[];
  version: number;
}

export interface IntegrationConnectionRepository {
  get(ctx: TenantContext, integrationId: IntegrationId): Promise<IntegrationConnection | null>;
}

export interface CredentialMaterial {
  /** Secret names are provider-defined; values exist only for the duration of the callback. */
  readonly values: Readonly<Record<string, string>>;
}

export interface IntegrationCredentialVault {
  /** Resolves credentials only inside a tenant/integration-bound callback. */
  withCredentials<T>(
    ctx: TenantContext,
    integration: IntegrationConnection,
    callback: (credentials: CredentialMaterial) => Promise<T>,
  ): Promise<T>;
}

export interface ProviderRuntimeContext {
  tenantId: TenantId;
  integrationId: IntegrationId;
  provider: string;
  grantedScopes: readonly string[];
}

export interface ProviderAdapterFactory {
  readonly provider: string;
  readonly version: string;
  readonly capabilities: readonly string[];
  create(
    context: ProviderRuntimeContext,
    credentials: CredentialMaterial,
  ): IntegrationAdapter;
}

export interface ResolvedIntegration {
  connection: IntegrationConnection;
  adapter: IntegrationAdapter;
}

export type IntegrationHubErrorCode =
  | "connection_not_found"
  | "tenant_mismatch"
  | "provider_not_registered"
  | "connection_not_ready"
  | "scope_mismatch"
  | "credential_unavailable"
  | "capability_mismatch";

export class IntegrationHubError extends Error {
  constructor(readonly code: IntegrationHubErrorCode, message: string) {
    super(message);
    this.name = "IntegrationHubError";
  }
}
