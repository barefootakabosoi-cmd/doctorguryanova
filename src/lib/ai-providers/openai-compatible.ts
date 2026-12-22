// OpenAI-compatible provider (works with DeepSeek, Kimi, Qwen, etc.)
// URL validation is applied to prevent SSRF attacks.

import type { ChatMessage } from "./types";
import { validateBaseUrl } from "./url-validation";

export async function chatCompletion(
  messages: ChatMessage[],
  model: string,
  apiKey: string,
  baseUrl: string,
  maxTokens: number = 2048
): Promise<{ content: string }> {
  // Validate the base URL before making any request
  const validation = await validateBaseUrl(baseUrl);
  if (!validation.valid) {
    throw new Error(`Некорректный URL: ${validation.error}`);
  }

  const url = `${baseUrl.replace(/\/$/, "")}/chat/completions`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: messages.map(m => ({ role: m.role, content: m.content })),
      temperature: 0.3,
      max_tokens: Math.max(256, Math.min(8192, Math.floor(maxTokens))),
    }),
    // Limit redirects to prevent SSRF bypass
    redirect: "error",
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    // Don't expose the full URL in error messages (security)
    throw new Error(`API error ${res.status}: ${text.slice(0, 200)}`);
  }

  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || "";
  return { content };
}

export async function testConnection(apiKey: string, baseUrl: string, model: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const result = await chatCompletion(
      [{ role: "user", content: "Ответь OK", timestamp: new Date().toISOString() }],
      model,
      apiKey,
      baseUrl
    );
    if (result.content) return { ok: true };
    return { ok: false, error: "Пустой ответ от API" };
  } catch (err: any) {
    return { ok: false, error: err.message || "Ошибка подключения" };
  }
}
