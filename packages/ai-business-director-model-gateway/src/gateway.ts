export interface ModelUsage { inputTokens: number; outputTokens: number; costMinor: number; currency: string; }
export interface ModelRequest {
  tenantId: string; task: string; model: string; promptVersion: string;
  trustedInstructions: string; untrustedContext: string; maxOutputTokens: number;
  timeoutMs: number;
}
export interface ModelResponse<T> { value: T; usage: ModelUsage; providerRequestId?: string; }
export interface ModelProvider {
  readonly id: string;
  readonly models: ReadonlyArray<string>;
  generate<T>(request: ModelRequest, signal: AbortSignal): Promise<ModelResponse<T>>;
}
export interface ModelBudget {
  /** Atomically reserve a tenant-scoped maximum cost before contacting the provider. */
  reserve(tenantId: string, amountMinor: number, currency: string, idempotencyKey: string): Promise<boolean>;
  settle(tenantId: string, idempotencyKey: string, actualAmountMinor: number): Promise<void>;
  release(tenantId: string, idempotencyKey: string): Promise<void>;
}
export interface ModelOutputValidator<T> { parse(value: unknown): T; }
export interface ModelGatewayConfig {
  provider: ModelProvider; budget: ModelBudget; allowedModels: ReadonlySet<string>;
  currency: string; maxInputChars: number; maxOutputTokens: number;
  maximumCostMinor: number;
}
export class ModelGatewayError extends Error {
  constructor(readonly code: "model_not_allowed" | "input_too_large" | "budget_denied" | "timeout" | "provider_failed" | "invalid_output" | "invalid_usage") {
    super(code); this.name = "ModelGatewayError";
  }
}

/**
 * Provider-neutral structured generation boundary. Untrusted business/web text
 * is passed separately from trusted instructions and must never be promoted
 * into system policy or tool authority by an adapter.
 */
export class ModelGateway {
  constructor(private readonly config: ModelGatewayConfig) {
    if (!config.currency || config.maxInputChars < 1 || config.maxOutputTokens < 1 ||
        config.maximumCostMinor < 1 || !config.allowedModels.size) throw new Error("invalid_model_gateway_config");
  }
  async generate<T>(
    request: ModelRequest, validator: ModelOutputValidator<T>, idempotencyKey: string,
  ): Promise<{ value: T; usage: ModelUsage; providerRequestId?: string }> {
    if (!this.config.allowedModels.has(request.model) || !this.config.provider.models.includes(request.model)) throw new ModelGatewayError("model_not_allowed");
    if (!request.tenantId || !request.task || !request.promptVersion || !idempotencyKey ||
        request.trustedInstructions.length + request.untrustedContext.length > this.config.maxInputChars ||
        request.maxOutputTokens < 1 || request.maxOutputTokens > this.config.maxOutputTokens ||
        request.timeoutMs < 1000 || request.timeoutMs > 120000) throw new ModelGatewayError("input_too_large");
    const reserved = await this.config.budget.reserve(request.tenantId,this.config.maximumCostMinor,this.config.currency,idempotencyKey);
    if (!reserved) throw new ModelGatewayError("budget_denied");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),request.timeoutMs);
    try {
      const result = await this.config.provider.generate<T>(request,controller.signal);
      const usage = result.usage;
      if (!Number.isSafeInteger(usage.inputTokens) || usage.inputTokens < 0 ||
          !Number.isSafeInteger(usage.outputTokens) || usage.outputTokens < 0 ||
          !Number.isSafeInteger(usage.costMinor) || usage.costMinor < 0 ||
          usage.costMinor > this.config.maximumCostMinor || usage.currency !== this.config.currency) {
        throw new ModelGatewayError("invalid_usage");
      }
      let value: T;
      try { value = validator.parse(result.value); } catch { throw new ModelGatewayError("invalid_output"); }
      await this.config.budget.settle(request.tenantId,idempotencyKey,usage.costMinor);
      return { value, usage, ...(result.providerRequestId ? { providerRequestId: result.providerRequestId } : {}) };
    } catch (error) {
      await this.config.budget.release(request.tenantId,idempotencyKey);
      if (error instanceof ModelGatewayError) throw error;
      if (controller.signal.aborted) throw new ModelGatewayError("timeout");
      throw new ModelGatewayError("provider_failed");
    } finally { clearTimeout(timeout); }
  }
}
