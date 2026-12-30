import { describe, expect, it, vi } from "vitest";
import { GigaChatModelProvider } from "../packages/ai-business-director-model-gateway/src/gigachat-provider";

const request = {
  tenantId: "tenant-1",
  task: "business_discovery",
  model: "GigaChat:latest",
  promptVersion: "test-v1",
  trustedInstructions: "Return JSON only",
  untrustedContext: "{\"business\":\"example\"}",
  maxOutputTokens: 200,
  timeoutMs: 10_000,
};

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("GigaChatModelProvider", () => {
  it("exchanges Client ID and base64 Client Secret for OAuth and calls the current API endpoint", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ access_token: "short-lived-token", expires_at: 1_800_000_000_000 }))
      .mockResolvedValueOnce(response({
        id: "request-123",
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 25, completion_tokens: 10 },
      }));
    const provider = new GigaChatModelProvider({
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: `client-id:${btoa("client-secret")}`,
      scope: "GIGACHAT_API_PERS",
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: ({ inputTokens, outputTokens }) => inputTokens + outputTokens,
      fetchImpl,
      now: () => 1_700_000_000_000,
    });

    const result = await provider.generate<{ ok: boolean }>(request, new AbortController().signal);

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [authUrl, authOptions] = fetchImpl.mock.calls[0];
    expect(String(authUrl)).toBe("https://ngw.devices.sberbank.ru:9443/api/v2/oauth");
    expect(new Headers(authOptions?.headers).get("Authorization")).toBe(
      `Basic ${btoa("client-id:client-secret")}`,
    );
    expect(authOptions?.body).toBe("scope=GIGACHAT_API_PERS");

    const [chatUrl, chatOptions] = fetchImpl.mock.calls[1];
    expect(String(chatUrl)).toBe("https://api.giga.chat/v1/chat/completions");
    expect(new Headers(chatOptions?.headers).get("Authorization")).toBe("Bearer short-lived-token");
    expect(result.value).toEqual({ ok: true });
    expect(result.usage).toEqual({
      inputTokens: 25,
      outputTokens: 10,
      costMinor: 35,
      currency: "EUR",
    });
    expect(result.providerRequestId).toBe("request-123");
  });

  it("uses the ready-to-use Authorization Key from Sber Studio without double encoding", async () => {
    const authorizationKey = btoa("client-id:client-secret");
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ access_token: "short-lived-token", expires_at: 1_800_000_000_000 }))
      .mockResolvedValueOnce(response({
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 2, completion_tokens: 3 },
      }));
    const provider = new GigaChatModelProvider({
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: authorizationKey,
      scope: "GIGACHAT_API_PERS",
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: () => 5,
      fetchImpl,
      now: () => 1_700_000_000_000,
    });

    await provider.generate(request, new AbortController().signal);

    const [, authOptions] = fetchImpl.mock.calls[0];
    expect(new Headers(authOptions?.headers).get("Authorization")).toBe(
      `Basic ${authorizationKey}`,
    );
  });

  it("reuses a still-valid OAuth token for subsequent completions", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ access_token: "cached-token", expires_at: 1_800_000_000_000 }))
      .mockResolvedValueOnce(response({
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }))
      .mockResolvedValueOnce(response({
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }));
    const provider = new GigaChatModelProvider({
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: `client-id:${btoa("client-secret")}`,
      scope: "GIGACHAT_API_PERS",
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: () => 1,
      fetchImpl,
      now: () => 1_700_000_000_000,
    });

    await provider.generate(request, new AbortController().signal);
    await provider.generate(request, new AbortController().signal);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("verifies OAuth and the model catalog without submitting a completion", async () => {
    const authorizationKey = btoa("client-id:client-secret");
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ access_token: "read-only-token", expires_at: 1_800_000_000_000 }))
      .mockResolvedValueOnce(response({ data: [{ id: "GigaChat:latest" }, { id: "GigaChat:pro" }] }));
    const provider = new GigaChatModelProvider({
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: authorizationKey,
      scope: "GIGACHAT_API_PERS",
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: () => 1,
      fetchImpl,
      now: () => 1_700_000_000_000,
    });

    const result = await provider.verifyConnection(new AbortController().signal);

    expect(result.modelIds).toEqual(["GigaChat:latest", "GigaChat:pro"]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [modelsUrl, modelsOptions] = fetchImpl.mock.calls[1];
    expect(String(modelsUrl)).toBe("https://api.giga.chat/v1/models");
    expect(modelsOptions?.method).toBe("GET");
    expect(new Headers(modelsOptions?.headers).get("Authorization")).toBe("Bearer read-only-token");
  });

  it("accepts plain-text completion only when explicitly enabled for conversational chat", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ access_token: "short-lived-token", expires_at: 1_800_000_000_000 }))
      .mockResolvedValueOnce(response({
        choices: [{ message: { content: "Метрика и Вебмастер ещё не проверены этим чатом." } }],
        usage: { prompt_tokens: 12, completion_tokens: 9 },
      }));
    const provider = new GigaChatModelProvider({
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: `client-id:${btoa("client-secret")}`,
      scope: "GIGACHAT_API_PERS",
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: () => 1,
      fetchImpl,
      now: () => 1_700_000_000_000,
      allowPlainTextOutput: true,
    });

    const result = await provider.generate(request, new AbortController().signal);

    expect(result.value).toBe("Метрика и Вебмастер ещё не проверены этим чатом.");
  });

  it("rejects non-allowlisted endpoints and unsupported OAuth scopes", () => {
    const base = {
      id: "gigachat",
      endpoint: "https://api.giga.chat/v1",
      allowedHosts: ["api.giga.chat"],
      clientCredentials: `client-id:${btoa("client-secret")}`,
      scope: "GIGACHAT_API_PERS" as const,
      models: ["GigaChat:latest"],
      currency: "EUR",
      estimateCostMinor: () => 1,
    };
    expect(() => new GigaChatModelProvider({ ...base, endpoint: "https://example.com/v1" })).toThrow(
      "invalid_model_provider_configuration",
    );
    expect(() => new GigaChatModelProvider({ ...base, scope: "INVALID" as never })).toThrow(
      "invalid_model_provider_configuration",
    );
  });
});
