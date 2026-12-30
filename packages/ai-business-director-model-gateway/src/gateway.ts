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
  reserve(tenantId: string, amountMinor: number, currency: string, idempotencyKey: string): Promise<boolean>;
  settle(tenantId: string, idempotencyKey: string, actualAmountMinor: number): Promise<void>;
  release(tenantId: string, idempotencyKey: string): Promise<void>;
}
export interface ModelOutputValidator<T> { parse(value: unknown): T; }
export interface ModelGatewayConfig {
  provider: ModelProvider; budget: ModelBudget; allowedModels: ReadonlySet<string>;
  currency: string; maxInputChars: number; maxOutputTokens: number;
  /** Optional owner-configured financial ceiling. Undefined means no monetary cap or reservation. */
  maximumCostMinor?: number;
  onStage?: (stage: "gateway_provider_response_received" | "gateway_usage_validate" | "gateway_budget_settle" | "gateway_output_validate" | "gateway_result_build") => void;
}
export type ModelProviderFailureStage = "oauth" | "completion";
export interface ModelProviderFailureDetails {
  stage: ModelProviderFailureStage;
  safeCode: string;
  httpStatus?: number;
}

/** Safe, structured provider failure. Never stores response bodies, credentials, or prompts. */
export class ModelProviderError extends Error {
  constructor(readonly details: ModelProviderFailureDetails) {
    super("model_provider_request_failed");
    this.name = "ModelProviderError";
  }
}

export class ModelGatewayError extends Error {
  constructor(
    readonly code: "model_not_allowed" | "input_too_large" | "budget_denied" | "timeout" | "provider_failed" | "invalid_output" | "invalid_usage" | "settlement_pending",
    readonly providerFailure?: ModelProviderFailureDetails,
  ) {
    super(code); this.name = "ModelGatewayError";
  }
}

/** Structured generation boundary. Untrusted business/web text never grants policy or tool authority. */
export class ModelGateway {
  constructor(private readonly config: ModelGatewayConfig) {
    if (!config.currency || config.maxInputChars < 1 || config.maxOutputTokens < 1 ||
        (config.maximumCostMinor !== undefined && (!Number.isSafeInteger(config.maximumCostMinor) || config.maximumCostMinor < 1)) ||
        !config.allowedModels.size) throw new Error("invalid_model_gateway_config");
  }
  async generate<T>(
    request: ModelRequest, validator: ModelOutputValidator<T>, idempotencyKey: string,
  ): Promise<{ value: T; usage: ModelUsage; providerRequestId?: string }> {
    if (!this.config.allowedModels.has(request.model) || !this.config.provider.models.includes(request.model)) throw new ModelGatewayError("model_not_allowed");
    if (!request.tenantId || !request.task || !request.promptVersion || !idempotencyKey ||
        request.trustedInstructions.length + request.untrustedContext.length > this.config.maxInputChars ||
        request.maxOutputTokens < 1 || request.maxOutputTokens > this.config.maxOutputTokens ||
        request.timeoutMs < 1000 || request.timeoutMs > 120000) throw new ModelGatewayError("input_too_large");

    // No owner-configured financial ceiling means no monetary reservation.
    // The provider may still report usage for later visibility/accounting.
    const hasFinancialCap = this.config.maximumCostMinor !== undefined;
    if (hasFinancialCap) {
      const reserved = await this.config.budget.reserve(
        request.tenantId, this.config.maximumCostMinor!, this.config.currency, idempotencyKey,
      );
      if (!reserved) throw new ModelGatewayError("budget_denied");
    }

    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let response: ModelResponse<T>;
    try {
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new ModelGatewayError("timeout"));
        }, request.timeoutMs);
      });
      response = await Promise.race([
        this.config.provider.generate<T>(request,controller.signal),
        timeoutPromise,
      ]);
    } catch (error) {
      // Provider outcome may be ambiguous: keep any reservation for reconciliation.
      if (error instanceof ModelGatewayError && error.code === "timeout") throw error;
      if (error instanceof ModelProviderError) throw new ModelGatewayError("provider_failed", error.details);
      throw new ModelGatewayError("provider_failed");
    } finally {
      if (timeout) clearTimeout(timeout);
    }

    this.config.onStage?.("gateway_provider_response_received");
    this.config.onStage?.("gateway_usage_validate");
    const usage = response.usage;
    if (!Number.isSafeInteger(usage.inputTokens) || usage.inputTokens < 0 ||
        !Number.isSafeInteger(usage.outputTokens) || usage.outputTokens < 0 ||
        !Number.isSafeInteger(usage.costMinor) || usage.costMinor < 0 ||
        (hasFinancialCap && usage.costMinor > this.config.maximumCostMinor!) ||
        usage.currency !== this.config.currency) {
      // Do not release a reservation after a provider may have incurred cost.
      throw new ModelGatewayError("invalid_usage");
    }
    if (hasFinancialCap) {
      this.config.onStage?.("gateway_budget_settle");
      try {
        await this.config.budget.settle(request.tenantId,idempotencyKey,usage.costMinor);
      } catch {
        // The reserved amount remains held until a reconciler confirms actual cost.
        throw new ModelGatewayError("settlement_pending");
      }
    }
    this.config.onStage?.("gateway_output_validate");
    let value: T;
    try { value = validator.parse(response.value); } catch { throw new ModelGatewayError("invalid_output"); }
    this.config.onStage?.("gateway_result_build");
    return { value, usage, ...(response.providerRequestId ? { providerRequestId: response.providerRequestId } : {}) };
  }
}
