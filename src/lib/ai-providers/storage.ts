// Redis-backed storage for AI provider settings and chat sessions.
// API keys are encrypted at rest using AES-256-GCM.
// If encryption is not available, saving settings fails with a clear error.

import { Redis } from "@upstash/redis";
import { encrypt, decrypt, isEncryptionAvailable } from "./encryption";
import type { AISettings, AISettingsPublic, ChatSession, AIRecommendation } from "./types";

const SETTINGS_KEY = "ai:provider:settings";
const SESSIONS_PREFIX = "ai:chat:session:";
const SESSIONS_INDEX = "ai:chat:sessions";
const RECOMMENDATIONS_PREFIX = "ai:rec:";

function getRedis(): Redis {
  return new Redis({
    url: process.env.KV_REST_API_URL || "",
    token: process.env.KV_REST_API_TOKEN || "",
  });
}

// --- Settings ---

export async function saveSettings(settings: AISettings): Promise<void> {
  // Never save API key as plaintext — require encryption
  if (!isEncryptionAvailable()) {
    throw new Error("ADMIN_API_SECRET не настроен. Невозможно зашифровать API-ключ. Добавьте ADMIN_API_SECRET в переменные окружения.");
  }
  if (!settings.apiKey) {
    throw new Error("API-ключ не может быть пустым");
  }

  const redis = getRedis();
  const toStore = {
    providerId: settings.providerId,
    model: settings.model,
    baseUrl: settings.baseUrl,
    clientId: settings.clientId,
    apiKey: encrypt(settings.apiKey),
    enabled: settings.enabled,
    configuredAt: settings.configuredAt,
  };
  await redis.set(SETTINGS_KEY, JSON.stringify(toStore));
}

export async function loadSettings(): Promise<AISettings | null> {
  const redis = getRedis();
  const raw = await redis.get(SETTINGS_KEY);
  if (!raw) return null;
  try {
    const data = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (data.apiKey) {
      try {
        data.apiKey = decrypt(data.apiKey);
      } catch {
        // If decryption fails, the key is corrupted or encryption key changed
        data.apiKey = "";
      }
    }
    return data as AISettings;
  } catch {
    return null;
  }
}

export async function getPublicSettings(): Promise<AISettingsPublic> {
  const settings = await loadSettings();
  // Fall back to Vercel env vars if Redis has no settings but GigaChat is configured via env
  const hasVercelGigachat = !!(process.env.GIGACHAT_CLIENT_ID && process.env.GIGACHAT_CLIENT_SECRET);

  if (!settings) {
    if (hasVercelGigachat) {
      return {
        providerId: 'gigachat',
        model: 'GigaChat:latest',
        enabled: true,
        configured: true,
        configuredAt: null,
      };
    }
    return { providerId: null, model: null, enabled: false, configured: false, configuredAt: null };
  }
  return {
    providerId: settings.providerId,
    model: settings.model,
    enabled: settings.enabled,
    configured: !!settings.apiKey || hasVercelGigachat,
    configuredAt: settings.configuredAt,
  };
}

export async function deleteSettings(): Promise<void> {
  const redis = getRedis();
  await redis.del(SETTINGS_KEY);
}

// --- Chat Sessions ---

export async function saveSession(session: ChatSession): Promise<void> {
  const redis = getRedis();
  await redis.set(`${SESSIONS_PREFIX}${session.id}`, JSON.stringify(session), { ex: 86400 * 90 });
  // Update index
  await redis.lrem(SESSIONS_INDEX, 0, session.id);
  await redis.lpush(SESSIONS_INDEX, session.id);
  await redis.ltrim(SESSIONS_INDEX, 0, 49); // Keep last 50 sessions
}

export async function loadSession(sessionId: string): Promise<ChatSession | null> {
  const redis = getRedis();
  const raw = await redis.get(`${SESSIONS_PREFIX}${sessionId}`);
  if (!raw) return null;
  try {
    return typeof raw === "string" ? JSON.parse(raw) : (raw as ChatSession);
  } catch {
    return null;
  }
}

export async function listSessions(): Promise<ChatSession[]> {
  const redis = getRedis();
  const ids = await redis.lrange(SESSIONS_INDEX, 0, 49);
  if (!ids || ids.length === 0) return [];
  const sessions: ChatSession[] = [];
  for (const id of ids) {
    const session = await loadSession(id);
    if (session) sessions.push(session);
  }
  return sessions;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const redis = getRedis();
  await redis.del(`${SESSIONS_PREFIX}${sessionId}`);
  await redis.lrem(SESSIONS_INDEX, 0, sessionId);
}

// --- Recommendations ---

export async function saveRecommendation(rec: AIRecommendation): Promise<void> {
  const redis = getRedis();
  await redis.set(`${RECOMMENDATIONS_PREFIX}${rec.id}`, JSON.stringify(rec), { ex: 86400 * 90 });
}

export async function loadRecommendation(id: string): Promise<AIRecommendation | null> {
  const redis = getRedis();
  const raw = await redis.get(`${RECOMMENDATIONS_PREFIX}${id}`);
  if (!raw) return null;
  try {
    return typeof raw === "string" ? JSON.parse(raw) : (raw as AIRecommendation);
  } catch {
    return null;
  }
}

export async function listRecommendations(): Promise<AIRecommendation[]> {
  const redis = getRedis();
  const keys = await redis.keys(`${RECOMMENDATIONS_PREFIX}*`);
  if (!keys || keys.length === 0) return [];
  const recs: AIRecommendation[] = [];
  for (const key of keys) {
    const raw = await redis.get(key);
    if (raw) {
      try {
        const rec = typeof raw === "string" ? JSON.parse(raw) : (raw as AIRecommendation);
        if (rec && rec.id) recs.push(rec);
      } catch { /* skip corrupt entries */ }
    }
  }
  return recs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updateRecommendationStatus(id: string, status: AIRecommendation["status"], reason?: string): Promise<void> {
  const rec = await loadRecommendation(id);
  if (!rec) return;
  rec.status = status;
  rec.updatedAt = new Date().toISOString();
  if (reason && status === "dismissed") rec.dismissedReason = reason;
  await saveRecommendation(rec);
}
