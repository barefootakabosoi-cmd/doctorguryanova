import { Redis } from "@upstash/redis";
import { z } from "zod";
import type { GeoData, GeoCheck, GeoSummary, SourceState, GeoPageAudit } from "@/lib/marketing/types";
import { getAllControlQueries } from "@/lib/geo/control-queries";
import { generateGeoRecommendations } from "@/lib/geo/recommendations";
import { auditAllTargetPages, clearAuditCache } from "@/lib/geo/geo-audit";

// ---------------------------------------------------------------------------
// Константы
// ---------------------------------------------------------------------------
const GEO_PREFIX = "marketing:geo:";
const GEO_CHECKS_KEY = `${GEO_PREFIX}checks`;
const GEO_SUMMARY_KEY = `${GEO_PREFIX}summary`;
const GEO_MAX_CHECKS = 500;

/** Домен сайта для фильтрации sourcePages */
const SITE_DOMAIN = "doctorguryanova.ru";
const SITE_DOMAIN_WWW = "www.doctorguryanova.ru";

// ---------------------------------------------------------------------------
// Redis-клиент (ленивый синглтон)
// ---------------------------------------------------------------------------
let _redis: Redis | null = null;

function getRedis(): Redis | null {
  if (_redis) return _redis;
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return null;
  _redis = new Redis({
    url: process.env.KV_REST_API_URL,
    token: process.env.KV_REST_API_TOKEN,
  });
  return _redis;
}

/** Сбросить синглтон Redis (для тестов) */
export function resetRedisSingleton(): void {
  _redis = null;
}

// ---------------------------------------------------------------------------
// PII-паттерны
// ---------------------------------------------------------------------------
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_RE = /(?:\+7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/;

function containsPii(text: string): boolean {
  return EMAIL_RE.test(text) || PHONE_RE.test(text);
}

const USERINFO_RE = /^https?:\/\/[^@\/\s]+@/;

const SECRET_QUERY_PARAMS = [
  "token", "api_key", "apikey", "api-key", "secret", "password", "passwd",
  "access_token", "access-token", "refresh_token", "refresh-token",
  "auth", "signature", "code", "state", "key",
];

function isPiiSafeUrl(url: string): boolean {
  if (USERINFO_RE.test(url)) return false;
  if (containsPii(url)) return false;
  try {
    const parsed = new URL(url);
    for (const [key] of parsed.searchParams) {
      if (SECRET_QUERY_PARAMS.includes(key.toLowerCase())) return false;
    }
  } catch {
    return false;
  }
  return true;
}

export function safeParseRedisJson<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return value as T;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Валидация
// ---------------------------------------------------------------------------
const httpsUrl = z
  .string()
  .regex(/^https:\/\//, "Only HTTPS URLs allowed")
  .max(2048)
  .refine((v) => isPiiSafeUrl(v), {
    message: "Source URL must not contain credentials, email addresses, or phone numbers",
  });

const piiCheckedString = (fieldName: string, maxLen: number) =>
  z
    .string()
    .min(1, `${fieldName} is required`)
    .max(maxLen, `${fieldName} max ${maxLen} characters`)
    .refine((v) => !containsPii(v), {
      message: `${fieldName} must not contain email addresses or phone numbers`,
    });

export const geoCheckInputSchema = z.object({
  provider: z.enum(["chatgpt", "gemini", "perplexity", "google-ai", "alice", "other"]),
  query: piiCheckedString("Query", 500),
  checkedAt: z.string().datetime({ message: "Invalid ISO datetime" }),
  siteMentioned: z.boolean(),
  doctorMentioned: z.boolean(),
  siteLinked: z.boolean(),
  sourceUrls: z.array(httpsUrl).max(20).default([]),
  competingSources: z
    .array(
      z
        .string()
        .min(1)
        .max(200)
        .refine((v) => !containsPii(v), {
          message: "Competing sources must not contain email addresses or phone numbers",
        }),
    )
    .max(20)
    .default([]),
  accuracy: z.enum(["correct", "partial", "incorrect", "not-mentioned"]),
  notes: z
    .string()
    .max(2000, "Notes max 2000 characters")
    .refine((v) => !v || !containsPii(v), {
      message: "Notes must not contain email addresses or phone numbers",
    })
    .optional(),
});

export type GeoCheckInput = z.infer<typeof geoCheckInputSchema>;

/** Нормализовать вход: siteLinked=false при siteMentioned=false */
function normalizeInput(input: GeoCheckInput): GeoCheckInput {
  return {
    ...input,
    siteLinked: input.siteMentioned ? input.siteLinked : false,
  };
}

// ---------------------------------------------------------------------------
// Внутренние функции
// ---------------------------------------------------------------------------
function redisSummaryKey(): string {
  return GEO_SUMMARY_KEY;
}

function redisCheckKey(id: string): string {
  return `${GEO_CHECKS_KEY}:${id}`;
}

function redisChecksIndexKey(): string {
  return `${GEO_CHECKS_KEY}:index`;
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Проверить, что URL относится к сайту (doctorguryanova.ru) */
function isOwnSourceUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.hostname === SITE_DOMAIN || parsed.hostname === SITE_DOMAIN_WWW;
  } catch {
    return false;
  }
}

/** Обновить summary после мутации */
async function recalcSummary(redis: Redis): Promise<GeoSummary> {
  const index: string[] = (await redis.smembers(redisChecksIndexKey())) ?? [];
  if (index.length === 0) {
    const empty: GeoSummary = {
      checks: 0,
      queries: 0,
      siteMentionRate: null,
      siteLinkRate: null,
      sourcePages: 0,
      lastCheckedAt: null,
    };
    await redis.set(redisSummaryKey(), JSON.stringify(empty));
    return empty;
  }

  const checkKeys = index.map(redisCheckKey);
  const raw = await redis.mget<unknown[]>(...checkKeys);
  const checks: GeoCheck[] = raw
    .map((r) => safeParseRedisJson<GeoCheck>(r))
    .filter((c): c is GeoCheck => c !== null);

  const uniqueQueries = new Set(checks.map((c) => c.query));
  const mentioned = checks.filter((c) => c.siteMentioned);
  const linked = checks.filter((c) => c.siteLinked);

  // sourcePages = уникальные sourceUrls, относящиеся к нашему сайту
  const ownSourceUrls = new Set(
    checks.flatMap((c) => c.sourceUrls.filter(isOwnSourceUrl)),
  );

  const dates = checks
    .map((c) => c.checkedAt)
    .filter(Boolean)
    .sort()
    .reverse();

  const summary: GeoSummary = {
    checks: checks.length,
    queries: uniqueQueries.size,
    siteMentionRate: checks.length > 0 ? +(mentioned.length / checks.length).toFixed(4) : null,
    siteLinkRate: checks.length > 0 ? +(linked.length / checks.length).toFixed(4) : null,
    sourcePages: ownSourceUrls.size,
    lastCheckedAt: dates[0] ?? null,
  };

  await redis.set(redisSummaryKey(), JSON.stringify(summary));
  return summary;
}

/** Создать source state для аудита на основе результатов */
function buildAuditSourceState(audits: GeoPageAudit[]): SourceState {
  const errored = audits.filter((a) => a.status === "error");
  const hasIssues = audits.filter((a) => a.status === "ok" && a.issues.length > 0);
  const allOk = audits.filter((a) => a.status === "ok" && a.issues.length === 0);

  if (audits.length === 0) {
    return {
      id: "geo-audit",
      label: "Аудит страниц",
      status: "not-configured",
      message: "Аудит страниц не проводился.",
      updatedAt: new Date().toISOString(),
    };
  }
  if (errored.length === audits.length) {
    return {
      id: "geo-audit",
      label: "Аудит страниц",
      status: "error",
      message: `Не удалось загрузить ни одной страницы (${errored.length} шт.).`,
      updatedAt: new Date().toISOString(),
    };
  }
  if (hasIssues.length > 0 || errored.length > 0) {
    return {
      id: "geo-audit",
      label: "Аудит страниц",
      status: "partial",
      message: `Проверено ${allOk.length} без замечаний, ${hasIssues.length} с замечаниями, ${errored.length} с ошибками.`,
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    id: "geo-audit",
    label: "Аудит страниц",
    status: "ok",
    message: `Все ${allOk.length} страниц проверены, замечаний нет.`,
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Публичные функции
// ---------------------------------------------------------------------------

/** GET /api/marketing/geo — прочитать GEO-данные (не пишет Redis) */
export async function readGeoData(): Promise<GeoData> {
  const redis = getRedis();
  const now = new Date().toISOString();

  // Аудит страниц — всегда, независимо от Redis
  const audits = await auditAllTargetPages("https://doctorguryanova.ru");

  // Redis-часть
  let summary: GeoSummary;
  let checks: GeoCheck[];
  let sources: SourceState[];

  if (!redis) {
    summary = {
      checks: 0,
      queries: 0,
      siteMentionRate: null,
      siteLinkRate: null,
      sourcePages: 0,
      lastCheckedAt: null,
    };
    checks = [];
    sources = [
      {
        id: "geo-manual",
        label: "Ручные проверки",
        status: "not-configured",
        message: "GEO-мониторинг работает в режиме ручных проверок. База данных Redis не настроена — история проверок не сохраняется. Настройте KV_REST_API_URL и KV_REST_API_TOKEN для хранения данных.",
        updatedAt: now,
      },
    ];
  } else {
    const [summaryRaw, index] = await Promise.all([
      redis.get<string>(redisSummaryKey()),
      redis.smembers(redisChecksIndexKey()),
    ]);

    const parsedSummary = safeParseRedisJson<GeoSummary>(summaryRaw);
    summary = parsedSummary ??
      { checks: 0, queries: 0, siteMentionRate: null, siteLinkRate: null, sourcePages: 0, lastCheckedAt: null };

    // SMEMBERS is unordered — load all up to GEO_MAX_CHECKS, sort by checkedAt, return last 50
    const allIds = index.slice(0, GEO_MAX_CHECKS);
    const checkKeys = allIds.map(redisCheckKey);
    const rawChecks = checkKeys.length > 0 ? await redis.mget<unknown[]>(...checkKeys) : [];
    const allChecks: GeoCheck[] = rawChecks
      .map((r) => safeParseRedisJson<GeoCheck>(r))
      .filter((c): c is GeoCheck => c !== null)
      .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
    checks = allChecks.slice(0, 50);

    sources = [
      {
        id: "geo-manual",
        label: "Ручные проверки",
        status: "ok",
        message: "GEO-мониторинг основан на ручных и полуавтоматических наблюдениях. Автоматические API AI-поиска (ChatGPT, Gemini, Perplexity, Google AI, Алиса) не предоставляют публичных эндпоинтов для программного получения данных об упоминаниях. Все проверки вносятся администратором вручную.",
        updatedAt: now,
      },
    ];
  }

  const recommendations = generateGeoRecommendations(summary, checks, audits);
  sources.push(buildAuditSourceState(audits));

  return {
    generatedAt: now,
    sources,
    summary,
    checks,
    audits,
    controlQueries: getAllControlQueries(),
    recommendations,
  };
}

/** POST /api/marketing/geo/checks — сохранить ручную проверку */
export async function saveGeoCheck(input: GeoCheckInput): Promise<{ check: GeoCheck; summary: GeoSummary }> {
  const redis = getRedis();
  if (!redis) {
    throw new Error("Redis not configured");
  }

  const normalized = normalizeInput(input);
  const id = makeId();
  const check: GeoCheck = {
    id,
    provider: normalized.provider,
    query: normalized.query,
    checkedAt: normalized.checkedAt,
    siteMentioned: normalized.siteMentioned,
    doctorMentioned: normalized.doctorMentioned,
    siteLinked: normalized.siteLinked,
    sourceUrls: normalized.sourceUrls,
    competingSources: normalized.competingSources,
    accuracy: normalized.accuracy,
    notes: normalized.notes ?? "",
  };

  // Сохраняем проверку
  await redis.set(redisCheckKey(id), JSON.stringify(check));

  // Добавляем в индекс
  await redis.sadd(redisChecksIndexKey(), id);

  // Обрезаем до GEO_MAX_CHECKS — удаляем самые старые по checkedAt
  const index = await redis.smembers(redisChecksIndexKey());
  if (index.length > GEO_MAX_CHECKS) {
    const checkKeys = index.map(redisCheckKey);
    const raw = await redis.mget<unknown[]>(...checkKeys);
    const withDates: Array<{ id: string; checkedAt: string }> = [];
    for (let i = 0; i < index.length; i++) {
      const r = raw[i];
      if (r) {
        const parsed = safeParseRedisJson<GeoCheck>(r);
        withDates.push({ id: index[i], checkedAt: parsed?.checkedAt ?? "" });
      }
    }
    withDates.sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
    const toRemove = withDates.slice(0, withDates.length - GEO_MAX_CHECKS).map((x) => x.id);
    if (toRemove.length > 0) {
      await redis.srem(redisChecksIndexKey(), ...toRemove);
      await Promise.all(toRemove.map((rid) => redis.del(redisCheckKey(rid))));
    }
  }

  // Пересчитываем summary
  const summary = await recalcSummary(redis);

  return { check, summary };
}
