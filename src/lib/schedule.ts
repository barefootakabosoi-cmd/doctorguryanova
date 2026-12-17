// schedule.ts — чистые функции и типы для расписания врача.
// Никаких зависимостей от Redis, только date-fns-free логика.
// Все временные сравнения — в timezone Europe/Moscow (UTC+3).

/** Один временной слот */
export interface TimeSlot {
  /** HH:mm */
  time: string;
  /** ISO date YYYY-MM-DD */
  date: string;
  available: boolean;
}

/** Интервал приёма: начало и конец в формате HH:mm */
export interface WorkingInterval {
  start: string;
  end: string;
}

/** Перерыв внутри интервала */
export interface BreakSlot {
  start: string;
  end: string;
}

/** Настройки одного дня недели (0=вс, 6=сб) */
export interface DayConfig {
  enabled: boolean;
  intervals: WorkingInterval[];
  breaks: BreakSlot[];
  /** Продолжительность одного слота в минутах */
  durationMinutes?: number;
}

/** Date override — переопределение конкретной даты */
export type OverrideType = "closed" | "vacation" | "sick" | "extra";

export interface DateOverride {
  date: string; // YYYY-MM-DD
  type: OverrideType;
  /** Если extra — можно указать свои интервалы */
  intervals?: WorkingInterval[];
  breaks?: BreakSlot[];
  durationMinutes?: number;
}

/** Полные настройки расписания */
export interface ScheduleSettings {
  /** По умолчанию длительность слота в минутах */
  durationMinutes: number;
  /** Настройки по дням недели: ключ — номер дня (0-6) */
  days: Record<number, DayConfig>;
  /** Переопределения дат */
  overrides: DateOverride[];
}

/** Результат генерации слотов для одной даты */
export interface SlotsResult {
  date: string;
  slots: TimeSlot[];
}

// ─── Zod-схемы для валидации ────────────────────────────────────────
import { z } from "zod";

/** Проверка, что строка — валидное время HH:mm */
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Проверка, что календарная дата существует */
function isValidCalendarDate(dateStr: string): boolean {
  const m = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const date = new Date(Date.UTC(year, month, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month && date.getUTCDate() === day;
}

const dateStrSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Формат YYYY-MM-DD")
  .refine(isValidCalendarDate, "Дата не существует (например, 31 февраля)");

const workingIntervalSchema = z.object({
  start: z.string().regex(timePattern, "Формат HH:mm (00-23:00-59)"),
  end: z.string().regex(timePattern, "Формат HH:mm (00-23:00-59)"),
});

const breakSlotSchema = z.object({
  start: z.string().regex(timePattern, "Формат HH:mm (00-23:00-59)"),
  end: z.string().regex(timePattern, "Формат HH:mm (00-23:00-59)"),
});

const dayConfigSchema = z.object({
  enabled: z.boolean(),
  intervals: z.array(workingIntervalSchema).default([]),
  breaks: z.array(breakSlotSchema).default([]),
  durationMinutes: z.number().int().min(10).max(120).optional(),
});

const dateOverrideSchema = z.object({
  date: dateStrSchema,
  type: z.enum(["closed", "vacation", "sick", "extra"]),
  intervals: z.array(workingIntervalSchema).optional(),
  breaks: z.array(breakSlotSchema).optional(),
  durationMinutes: z.number().int().min(10).max(120).optional(),
});

export const scheduleSettingsSchema = z.object({
  durationMinutes: z.number().int().min(10).max(120),
  days: z.record(
    z.string().regex(/^[0-6]$/),
    dayConfigSchema
  ),
  overrides: z.array(dateOverrideSchema).default([]),
});

export type ScheduleSettingsInput = z.input<typeof scheduleSettingsSchema>;

// ─── Константы ──────────────────────────────────────────────────────

/** Смещение Europe/Moscow относительно UTC в минутах (UTC+3, без DST) */
const MSK_OFFSET_MINUTES = 180;

// ─── Утилиты времени ────────────────────────────────────────────────

/** Преобразует HH:mm в минуты от полуночи */
function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

/** Форматирует минуты от полуночи обратно в HH:mm */
function fromMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * Возвращает true, если timeStr — валидное HH:mm с корректным диапазоном.
 */
function isValidTime(timeStr: string): boolean {
  return timePattern.test(timeStr);
}

/**
 * Возвращает YYYY-MM-DD строку сегодняшнего дня по Москве.
 */
export function getMoscowDateString(now: Date): string {
  const msk = new Date(now.getTime() + MSK_OFFSET_MINUTES * 60 * 1000);
  const y = msk.getUTCFullYear();
  const m = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const d = String(msk.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDayOfWeekForDate(date: string): number {
  return new Date(Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10))
  )).getUTCDay();
}

export function addDaysToDateString(date: string, days: number): string {
  const result = new Date(Date.UTC(
    Number(date.slice(0, 4)),
    Number(date.slice(5, 7)) - 1,
    Number(date.slice(8, 10))
  ));
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

/**
 * Возвращает минуты от полуночи по Москве для данного UTC Date.
 * Например: new Date("2026-12-15T07:30:00Z") → 10*60+30 = 630 (10:30 MSK)
 */
function currentMoscowMinutes(now: Date): number {
  const msk = new Date(now.getTime() + MSK_OFFSET_MINUTES * 60 * 1000);
  return msk.getUTCHours() * 60 + msk.getUTCMinutes();
}

// ─── Основная функция ───────────────────────────────────────────────

/**
 * Генерирует слоты для указанной даты на основе настроек расписания.
 *
 * @param settings — настройки расписания
 * @param date — дата в формате YYYY-MM-DD
 * @param now — опциональный момент «сейчас» в UTC (для тестов; по умолчанию new Date())
 * @returns SlotsResult со списком слотов, у каждого проставлен available
 *
 * Логика available:
 *   - если date < сегодня по Москве → все слоты не available
 *   - если date === сегодня по Москве → слоты с временем ≤ текущего MSK времени не available
 *   - если date > сегодня по Москве → все слоты available
 */
export function generateSlotsForDate(
  settings: ScheduleSettings,
  date: string,
  now?: Date
): SlotsResult {
  if (!isValidCalendarDate(date)) return { date, slots: [] };

  const dayOfWeek = getDayOfWeekForDate(date);

  // Определяем день по Москве
  const nowDt = now ?? new Date();
  const todayStr = getMoscowDateString(nowDt);

  // Проверяем override для этой даты
  const override = settings.overrides.find((o) => o.date === date);
  if (override) {
    if (override.type === "closed" || override.type === "vacation" || override.type === "sick") {
      return { date, slots: [] };
    }
    // extra — открываем день со своими интервалами
    const intervals = override.intervals || [];
    const breaks = override.breaks || [];
    const duration = override.durationMinutes ?? settings.durationMinutes;
    return generateFromIntervals(date, intervals, breaks, duration, todayStr, nowDt);
  }

  // Проверяем настройку дня недели
  const dayConfig = settings.days[dayOfWeek];
  if (!dayConfig || !dayConfig.enabled) {
    return { date, slots: [] };
  }

  const intervals = dayConfig.intervals || [];
  const breaks = dayConfig.breaks || [];
  const duration = dayConfig.durationMinutes ?? settings.durationMinutes;

  return generateFromIntervals(date, intervals, breaks, duration, todayStr, nowDt);
}

/** Внутренняя: генерация слотов из интервалов */
function generateFromIntervals(
  date: string,
  intervals: WorkingInterval[],
  breaks: BreakSlot[],
  durationMinutes: number,
  todayStr: string,
  now: Date
): SlotsResult {
  if (!durationMinutes || intervals.length === 0) {
    return { date, slots: [] };
  }

  const isPast = date < todayStr;
  const isToday = date === todayStr;
  const nowMskMinutes = isToday ? currentMoscowMinutes(now) : 0;

  const slots: TimeSlot[] = [];

  for (const interval of intervals) {
    if (!isValidTime(interval.start) || !isValidTime(interval.end)) continue;
    if (toMinutes(interval.start) >= toMinutes(interval.end)) continue;

    const startMin = toMinutes(interval.start);
    const endMin = toMinutes(interval.end);

    let slotStart = startMin;
    while (slotStart + durationMinutes <= endMin) {
      const slotEnd = slotStart + durationMinutes;

      // Проверка пересечения с перерывами
      const inBreak = breaks.some((b) => {
        if (!isValidTime(b.start) || !isValidTime(b.end)) return false;
        const bStart = toMinutes(b.start);
        const bEnd = toMinutes(b.end);
        return slotStart < bEnd && slotEnd > bStart;
      });

      if (!inBreak) {
        const timeStr = fromMinutes(slotStart);
        let available = true;
        if (isPast) {
          available = false;
        } else if (isToday) {
          available = slotStart > nowMskMinutes;
        }
        slots.push({ time: timeStr, date, available });
      }

      slotStart += durationMinutes;
    }
  }

  const uniqueSlots = [...new Map(slots.map((slot) => [slot.time, slot])).values()];
  return { date, slots: uniqueSlots.sort((a, b) => a.time.localeCompare(b.time)) };
}

// ─── Настройки по умолчанию ─────────────────────────────────────────

/** Постоянный приём: вторник и четверг, 40 минут приём + 20 минут перерыв. */
export function defaultScheduleSettings(): ScheduleSettings {
  const days: Record<number, DayConfig> = {};
  for (let i = 0; i <= 6; i++) {
    const isRegularDay = i === 2 || i === 4;
    days[i] = {
      enabled: isRegularDay,
      intervals: isRegularDay ? [
        { start: "12:00", end: "12:40" },
        { start: "13:00", end: "13:40" },
        { start: "14:00", end: "14:40" },
        { start: "15:00", end: "15:40" },
        { start: "16:00", end: "16:40" },
        { start: "17:00", end: "17:40" },
      ] : [],
      breaks: [],
    };
  }
  return {
    durationMinutes: 40,
    days,
    overrides: [],
  };
}
