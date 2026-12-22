// AI Provider system — types and interfaces

export type AIProviderId = "gigachat" | "openai-compatible";

export interface AIProviderConfig {
  id: AIProviderId;
  label: string;
  requiresClientId: boolean;
  requiresApiKey: boolean;
  requiresBaseUrl: boolean;
  defaultModel: string;
  models: string[];
}

export interface AISettings {
  providerId: AIProviderId;
  model: string;
  baseUrl: string;
  clientId: string;
  apiKey: string; // encrypted
  enabled: boolean;
  configuredAt: string;
}

export interface AISettingsPublic {
  providerId: AIProviderId | null;
  model: string | null;
  enabled: boolean;
  configured: boolean;
  configuredAt: string | null;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AIRecommendation {
  id: string;
  title: string;
  description: string;
  basis: string;
  priority: "critical" | "high" | "medium" | "low";
  expectedEffect: string;
  effort: "minimal" | "small" | "medium" | "significant";
  actions: string[];
  verificationMethod: string;
  status: "new" | "accepted" | "in-progress" | "done" | "dismissed";
  createdAt: string;
  updatedAt: string;
  dismissedReason?: string;
}

export const AVAILABLE_PROVIDERS: AIProviderConfig[] = [
  {
    id: "gigachat",
    label: "GigaChat (Сбер)",
    requiresClientId: true,
    requiresApiKey: true,
    requiresBaseUrl: false,
    defaultModel: "GigaChat:latest",
    models: ["GigaChat:latest", "GigaChat-Pro:latest", "GigaChat-Plus:latest"],
  },
  {
    id: "openai-compatible",
    label: "OpenAI-совместимый",
    requiresClientId: false,
    requiresApiKey: true,
    requiresBaseUrl: true,
    defaultModel: "gpt-4o-mini",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4-turbo", "gpt-3.5-turbo", "deepseek-chat", "qwen-turbo"],
  },
];
