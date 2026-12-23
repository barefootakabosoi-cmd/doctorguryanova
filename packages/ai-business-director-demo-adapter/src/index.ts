import type { IntegrationAdapter, AdapterExecutionRequest, AdapterExecutionResult } from "../../ai-business-director-core/src/ports";
import type { CurrencyCode, TenantId } from "../../ai-business-director-core/src/contracts";
import type { CredentialMaterial, ProviderAdapterFactory } from "../../ai-business-director-integration-hub/src/contracts";

const CAPABILITIES = ["ads.campaign.read", "ads.campaign.write"] as const;
const ALLOWED_OPERATIONS = new Set(["list_campaigns", "create_campaign", "update_campaign", "pause_campaign"]);

interface DemoRecord {
  tenantId: TenantId;
  idempotencyKey: string;
  operation: string;
  safeSummary: string;
  providerRequestId: string;
}

/**
 * Deterministic local simulator. It never makes network calls and never
 * contacts an advertising account. It is not a production provider adapter.
 */
export class DemoAdsAdapter implements IntegrationAdapter {
  readonly provider = "demo-ads";
  readonly capabilities = [...CAPABILITIES];
  private readonly records = new Map<string, DemoRecord>();

  async healthCheck(_tenantId: TenantId, _integrationId: string): Promise<"healthy"> {
    return "healthy";
  }

  async execute(request: AdapterExecutionRequest): Promise<AdapterExecutionResult> {
    const { action } = request;
    if (!this.capabilities.some((capability) => capability === action.capability)) {
      throw new Error("Demo adapter capability is not supported.");
    }
    if (!ALLOWED_OPERATIONS.has(action.operation)) {
      throw new Error("Demo adapter operation is not allowlisted.");
    }

    const isReadOperation = action.operation === "list_campaigns";
    if (isReadOperation !== (action.capability === "ads.campaign.read")) {
      throw new Error("Demo adapter operation does not match the requested capability.");
    }

    const key = this.recordKey(request.tenantId, request.idempotencyKey);
    const existing = this.records.get(key);
    if (existing) {
      if (existing.operation !== action.operation) {
        throw new Error("Idempotency key conflict.");
      }
      return {
        providerRequestId: existing.providerRequestId,
        safeSummary: existing.safeSummary,
        actualCost: { amountMinor: 0, currency: action.estimatedCost?.currency ?? ("RUB" as CurrencyCode) },
      };
    }

    const record: DemoRecord = {
      tenantId: request.tenantId,
      idempotencyKey: request.idempotencyKey,
      operation: action.operation,
      safeSummary: "[DEMO ONLY] Simulated " + action.operation + "; no external account was changed.",
      providerRequestId: "demo_" + this.hash(key),
    };
    this.records.set(key, record);
    return {
      providerRequestId: record.providerRequestId,
      safeSummary: record.safeSummary,
      actualCost: { amountMinor: 0, currency: action.estimatedCost?.currency ?? ("RUB" as never) },
    };
  }

  async verify(request: AdapterExecutionRequest, result: AdapterExecutionResult) {
    const record = this.records.get(this.recordKey(request.tenantId, request.idempotencyKey));
    return {
      verified: Boolean(record && record.providerRequestId === result.providerRequestId),
      reason: record ? undefined : "No matching demo execution record exists.",
    };
  }

  private recordKey(tenantId: TenantId, idempotencyKey: string): string {
    return tenantId + ":" + idempotencyKey;
  }

  private hash(value: string): string {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i += 1) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }
}

export function createDemoAdsAdapterFactory(): ProviderAdapterFactory {
  return {
    provider: "demo-ads",
    version: "1.0.0",
    capabilities: [...CAPABILITIES],
    create: (_context, _credentials: CredentialMaterial) => new DemoAdsAdapter(),
  };
}
