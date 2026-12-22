// Provider router — selects the right implementation based on settings
// Medical data filter is applied before sending any user message to an external AI provider.
// Falls back to Vercel env vars for GigaChat if admin panel not configured.

import type { ChatMessage, AIRecommendation } from "./types";
import { loadSettings } from "./storage";
import * as gigachat from "./gigachat";
import * as openai from "./openai-compatible";
import { buildMarketingContext, buildSystemPrompt } from "./context";
import { saveRecommendation, listRecommendations } from "./storage";
import { checkMedicalContent } from "./medical-filter";

export async function chat(messages: ChatMessage[]): Promise<{ content: string; error?: string }> {
  const settings = await loadSettings();

  // Try admin settings first, fall back to Vercel env vars for GigaChat
  const providerId = settings?.providerId || "gigachat";
  const enabled = settings?.enabled ?? true;
  const model = settings?.model || "GigaChat:latest";

  // Credentials: admin settings → Vercel env vars
  const clientId = settings?.clientId || process.env.GIGACHAT_CLIENT_ID || "";
  const apiKey = settings?.apiKey || process.env.GIGACHAT_CLIENT_SECRET || "";
  const baseUrl = settings?.baseUrl || "";

  if (!enabled) {
    return { content: "", error: "ИИ отключён. Включите в разделе «Настройки ИИ»." };
  }

  const hasGigachatCreds = clientId && apiKey;
  const hasOpenaiCreds = apiKey && baseUrl;

  if (providerId === "gigachat" && !hasGigachatCreds) {
    return { content: "", error: "GigaChat не настроен. Добавьте учетные данные в «Настройки ИИ» или задайте GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET в Vercel." };
  }

  if (providerId === "openai-compatible" && !hasOpenaiCreds) {
    return { content: "", error: "API-ключ не настроен. Добавьте в «Настройки ИИ»." };
  }

  try {
    let result: { content: string };

    if (providerId === "gigachat") {
      result = await gigachat.chatCompletion(messages, model, clientId, apiKey);
    } else if (providerId === "openai-compatible") {
      result = await openai.chatCompletion(messages, model, apiKey, baseUrl);
    } else {
      return { content: "", error: `Провайдер ${providerId} не поддерживается` };
    }

    return result;
  } catch (err: any) {
    return { content: "", error: err.message || "Ошибка при обращении к ИИ" };
  }
}

export async function analyzeWithContext(userMessage: string, sessionHistory: ChatMessage[]): Promise<{
  content: string;
  error?: string;
  recommendations?: AIRecommendation[];
}> {
  // Double-check medical content (primary check is in chat route)
  const medicalCheck = checkMedicalContent(userMessage);
  if (medicalCheck.blocked) {
    return {
      content: "",
      error: medicalCheck.reason || "Сообщение содержит потенциальные медицинские персональные данные.",
    };
  }

  const ctx = await buildMarketingContext("30d");
  const systemPrompt = buildSystemPrompt(ctx);

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt, timestamp: new Date().toISOString() },
    ...sessionHistory.slice(-20), // Keep last 20 messages for context
    { role: "user", content: userMessage, timestamp: new Date().toISOString() },
  ];

  const result = await chat(messages);
  return result;
}

export async function testProviderConnection(
  providerId: string,
  clientId: string,
  apiKey: string,
  baseUrl: string,
  model: string
): Promise<{ ok: boolean; error?: string }> {
  if (providerId === "gigachat") {
    return gigachat.testConnection(clientId, apiKey);
  } else if (providerId === "openai-compatible") {
    return openai.testConnection(apiKey, baseUrl, model);
  }
  return { ok: false, error: "Неизвестный провайдер" };
}

export async function generateRecommendations(): Promise<AIRecommendation[]> {
  const ctx = await buildMarketingContext("30d");
  const systemPrompt = buildSystemPrompt(ctx);
  const existing = await listRecommendations();

  const messages: ChatMessage[] = [
    {
      role: "system",
      content: systemPrompt + `\n\nНа основе данных составь список из 3-5 конкретных рекомендаций.
Каждая рекомендация должна быть в формате JSON с полями: title, description, basis, priority (critical/high/medium/low), expectedEffect, effort (minimal/small/medium/significant), actions (массив строк), verificationMethod.
Ответ должен быть ТОЛЬКО валидным JSON-массивом.`,
      timestamp: new Date().toISOString(),
    },
    {
      role: "user",
      content: `Составь маркетинговые рекомендации на основе данных. ${existing.length > 0 ? "Уже есть рекомендации со статусами: " + existing.map(r => r.title + " (" + r.status + ")").join(", ") : ""}`,
      timestamp: new Date().toISOString(),
    },
  ];

  const result = await chat(messages);
  if (result.error || !result.content) return [];

  try {
    const parsed = JSON.parse(result.content);
    if (!Array.isArray(parsed)) return [];

    const recs: AIRecommendation[] = [];
    for (const item of parsed) {
      if (!item.title || !item.description) continue;
      const rec: AIRecommendation = {
        id: `ai-rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        title: item.title,
        description: item.description,
        basis: item.basis || "На основе анализа данных сайта",
        priority: item.priority || "medium",
        expectedEffect: item.expectedEffect || "",
        effort: item.effort || "medium",
        actions: item.actions || [],
        verificationMethod: item.verificationMethod || "",
        status: "new",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      recs.push(rec);
    }

    // Save new recommendations
    for (const rec of recs) {
      await saveRecommendation(rec);
    }

    return recs;
  } catch {
    return [];
  }
}

export { testConnection } from "./gigachat";
