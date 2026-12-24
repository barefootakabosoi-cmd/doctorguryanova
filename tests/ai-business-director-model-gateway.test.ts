import { describe, expect, it, vi } from "vitest";
import { ModelGateway, ModelGatewayError, type ModelBudget, type ModelProvider } from "../packages/ai-business-director-model-gateway/src";

function setup(providerOverride?: Partial<ModelProvider>, budgetOverride?: Partial<ModelBudget>) {
  const budget: ModelBudget = {
    reserve: vi.fn(async () => true), settle: vi.fn(async () => undefined), release: vi.fn(async () => undefined),
    ...budgetOverride,
  };
  const defaultGenerate = vi.fn(async () => ({
    value: { ok: true }, usage: { inputTokens: 10, outputTokens: 5, costMinor: 12, currency: "RUB" },
  })) as unknown as ModelProvider["generate"];
  const provider: ModelProvider = {
    id: "fake", models: ["safe-model"], generate: defaultGenerate, ...providerOverride,
  };
  const gateway = new ModelGateway({
    provider, budget, allowedModels: new Set(["safe-model"]), currency: "RUB",
    maxInputChars: 10000, maxOutputTokens: 1000, maximumCostMinor: 100,
  });
  return { gateway, budget, provider };
}
const request = {
  tenantId: "tenant-1", task: "classify_opportunity", model: "safe-model", promptVersion: "v1",
  trustedInstructions: "Return JSON only.", untrustedContext: "Customer supplied text",
  maxOutputTokens: 100, timeoutMs: 5000,
};
const validator = { parse(value: unknown) {
  if (!value || typeof value !== "object" || (value as { ok?: unknown }).ok !== true) throw new Error("invalid");
  return value as { ok: true };
} };

describe("ModelGateway", () => {
  it("reserves before calling provider and settles actual cost", async () => {
    const { gateway, budget, provider } = setup();
    const result = await gateway.generate(request, validator, "idem-1");
    expect(result.value).toEqual({ ok: true });
    expect(budget.reserve).toHaveBeenCalledWith("tenant-1", 100, "RUB", "idem-1");
    expect(provider.generate).toHaveBeenCalledOnce();
    expect(budget.settle).toHaveBeenCalledWith("tenant-1", "idem-1", 12);
  });
  it("rejects models outside the owner allow-list before reserving", async () => {
    const { gateway, budget } = setup();
    await expect(gateway.generate({ ...request, model: "other" }, validator, "idem-2"))
      .rejects.toMatchObject({ code: "model_not_allowed" });
    expect(budget.reserve).not.toHaveBeenCalled();
  });
  it("does not release reservations when provider outcome is ambiguous", async () => {
    const failedGenerate = vi.fn(async () => { throw new Error("private provider error"); }) as unknown as ModelProvider["generate"];
    const { gateway, budget } = setup({ generate: failedGenerate });
    await expect(gateway.generate(request, validator, "idem-3")).rejects.toMatchObject({ code: "provider_failed" });
    expect(budget.release).not.toHaveBeenCalled();
  });
  it("keeps reservation held if settlement fails", async () => {
    const { gateway, budget } = setup(undefined, { settle: vi.fn(async () => { throw new Error("db"); }) });
    await expect(gateway.generate(request, validator, "idem-4")).rejects.toMatchObject({ code: "settlement_pending" });
    expect(budget.release).not.toHaveBeenCalled();
  });
  it("charges reported usage before rejecting malformed structured output", async () => {
    const malformedGenerate = vi.fn(async () => ({
      value: { ok: false }, usage: { inputTokens: 10, outputTokens: 5, costMinor: 12, currency: "RUB" },
    })) as unknown as ModelProvider["generate"];
    const { gateway, budget } = setup({ generate: malformedGenerate });
    await expect(gateway.generate(request, validator, "idem-5")).rejects.toBeInstanceOf(ModelGatewayError);
    expect(budget.settle).toHaveBeenCalledWith("tenant-1", "idem-5", 12);
  });
  it("rejects provider-reported cost above the reservation ceiling", async () => {
    const expensiveGenerate = vi.fn(async () => ({
      value: { ok: true }, usage: { inputTokens: 1, outputTokens: 1, costMinor: 101, currency: "RUB" },
    })) as unknown as ModelProvider["generate"];
    const { gateway, budget } = setup({ generate: expensiveGenerate });
    await expect(gateway.generate(request, validator, "idem-6")).rejects.toMatchObject({ code: "invalid_usage" });
    expect(budget.release).not.toHaveBeenCalled();
  });
});
