// schedule-store.ts — Redis-слой для расписания.
// Экспортирует функции для чтения/записи настроек и получения доступных слотов.

import { Redis } from "@upstash/redis";
import {
  type ScheduleSettings,
  type SlotsResult,
  scheduleSettingsSchema,
  defaultScheduleSettings,
  generateSlotsForDate,
} from "@/lib/schedule";

const SCHEDULE_KEY = "schedule:settings";

/** Типизированная обёртка для парсинга Upstash JSON (может быть строкой или объектом) */
function parseSettings(raw: unknown): ScheduleSettings {
  if (!raw) return defaultScheduleSettings();

  let obj: unknown = raw;

  // Upstash может вернуть JSON-строку
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return defaultScheduleSettings();
    }
  }

  if (typeof obj !== "object" || obj === null) return defaultScheduleSettings();

  const result = scheduleSettingsSchema.safeParse(obj);
  if (!result.success) {
    console.warn("schedule-store: invalid settings in Redis, using defaults", result.error.issues);
    return defaultScheduleSettings();
  }
  return result.data as ScheduleSettings;
}

/**
 * Получает настройки расписания из Redis.
 * Если ключ отсутствует или данные некорректны — возвращает default.
 */
export async function getSchedule(redis: Redis): Promise<ScheduleSettings> {
  let raw: unknown;
  try {
    raw = await redis.get(SCHEDULE_KEY);
  } catch {
    throw new Error("KV temporarily unavailable");
  }
  return parseSettings(raw);
}

/**
 * Сохраняет настройки расписания в Redis (без expiry).
 */
export async function setSchedule(
  redis: Redis,
  settings: ScheduleSettings
): Promise<void> {
  const parsed = scheduleSettingsSchema.parse(settings);
  await redis.set(SCHEDULE_KEY, JSON.stringify(parsed));
}

/**
 * Возвращает доступные слоты для указанной даты.
 * Фильтрует занятые слоты через Redis (ключи `booking:YYYY-MM-DD:HH:mm`).
 * now — опционально для тестов; если не указан — используется new Date().
 * Если KV не настроен — возвращает 503 (выбрасывает ошибку).
 */
export async function getAvailableSlots(
  redis: Redis,
  date: string,
  now?: Date
): Promise<SlotsResult> {
  if (!process.env.KV_REST_API_URL) {
    throw new Error("KV not configured");
  }

  const settings = await getSchedule(redis);
  const result = generateSlotsForDate(settings, date, now);

  // Фильтруем только будущие (available) слоты и проверяем занятость
  const futureSlots = result.slots.filter((s) => s.available);

  if (futureSlots.length === 0) {
    return { date, slots: [] };
  }

  // Pipeline для проверки занятости
  const pipeline = redis.pipeline();
  for (const slot of futureSlots) {
    pipeline.get(`booking:${slot.date}:${slot.time}`);
  }

  let results: unknown[];
  try {
    results = await pipeline.exec();
  } catch {
    throw new Error("KV temporarily unavailable");
  }

  const available = futureSlots.filter((_, i) => !Boolean(results[i]));
  return { date, slots: available };
}
