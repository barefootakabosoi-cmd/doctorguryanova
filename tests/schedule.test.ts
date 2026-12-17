import { describe, it, expect } from "vitest";
import {
  addDaysToDateString,
  generateSlotsForDate,
  defaultScheduleSettings,
  getDayOfWeekForDate,
  getMoscowDateString,
  scheduleSettingsSchema,
} from "@/lib/schedule";
import type { ScheduleSettings, DayConfig } from "@/lib/schedule";

// ─── Хелпер ─────────────────────────────────────────────────────────

function makeSettings(days: Partial<Record<number, Partial<DayConfig>>> = {}): ScheduleSettings {
  const base = defaultScheduleSettings();
  for (const [day, patch] of Object.entries(days)) {
    const d = Number(day);
    base.days[d] = { ...base.days[d], ...patch };
  }
  return base;
}

describe("календарные даты Europe/Moscow", () => {
  it("определяет московскую дату на границе суток", () => {
    expect(getMoscowDateString(new Date("2026-12-31T20:59:59Z"))).toBe("2026-12-31");
    expect(getMoscowDateString(new Date("2026-12-31T21:00:00Z"))).toBe("2027-01-01");
  });

  it("сохраняет день недели независимо от локального часового пояса", () => {
    expect(getDayOfWeekForDate("2026-12-13")).toBe(0);
    expect(getDayOfWeekForDate("2027-01-01")).toBe(5);
  });

  it("добавляет дни через границы месяца и года без смещения даты", () => {
    expect(addDaysToDateString("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDaysToDateString("2027-01-01", 30)).toBe("2027-01-31");
    expect(addDaysToDateString("2028-02-28", 1)).toBe("2028-02-29");
  });
});

// ─── 1. Настройки по умолчанию ──────────────────────────────────────

describe("defaultScheduleSettings", () => {
  it("постоянный приём открыт только по вторникам и четвергам", () => {
    const s = defaultScheduleSettings();
    expect(s.days[0].enabled).toBe(false); // вс
    expect(s.days[1].enabled).toBe(false); // пн
    expect(s.days[2].enabled).toBe(true);  // вт
    expect(s.days[3].enabled).toBe(false); // ср
    expect(s.days[4].enabled).toBe(true);  // чт
    expect(s.days[5].enabled).toBe(false); // пт
    expect(s.days[6].enabled).toBe(false); // сб
  });

  it("durationMinutes = 40", () => {
    const s = defaultScheduleSettings();
    expect(s.durationMinutes).toBe(40);
  });

  it("создаёт шесть приёмов с 20-минутным отдыхом во вторник и четверг", () => {
    const s = defaultScheduleSettings();
    const now = new Date("2026-12-01T09:00:00Z");
    const expected = ["12:00", "13:00", "14:00", "15:00", "16:00", "17:00"];
    expect(generateSlotsForDate(s, "2026-12-15", now).slots.map((slot) => slot.time)).toEqual(expected);
    expect(generateSlotsForDate(s, "2026-12-17", now).slots.map((slot) => slot.time)).toEqual(expected);
  });

  it("не создаёт постоянные слоты в остальные дни", () => {
    const s = defaultScheduleSettings();
    expect(generateSlotsForDate(s, "2026-12-13").slots).toEqual([]);
    expect(generateSlotsForDate(s, "2026-12-19").slots).toEqual([]);
  });

  it("overrides пуст", () => {
    const s = defaultScheduleSettings();
    expect(s.overrides).toEqual([]);
  });
});

// ─── 2. Нулевые слоты ───────────────────────────────────────────────

describe("generateSlotsForDate — нулевые слоты", () => {
  it("выключенный день даёт 0 слотов", () => {
    const s = makeSettings({ 1: { enabled: false } });
    const result = generateSlotsForDate(s, "2026-12-14"); // Пн
    expect(result.slots).toEqual([]);
  });

  it("включённый день без интервалов даёт 0 слотов", () => {
    const s = makeSettings({ 2: { enabled: true, intervals: [] } });
    const result = generateSlotsForDate(s, "2026-12-15"); // Вт
    expect(result.slots).toEqual([]);
  });

  it("durationMinutes не задан → 0 слотов (нет длительности)", () => {
    const s: ScheduleSettings = {
      durationMinutes: 0 as any, // 0 — falsy
      days: { "2": { enabled: true, intervals: [{ start: "09:00", end: "10:00" }], breaks: [] } },
      overrides: [],
    };
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toEqual([]);
  });

  it("date override closed → 0 слотов", () => {
    const s = makeSettings({ 2: { enabled: true, intervals: [{ start: "09:00", end: "17:00" }] } });
    s.overrides = [{ date: "2026-12-15", type: "closed" }];
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toEqual([]);
  });

  it("date override vacation → 0 слотов", () => {
    const s = makeSettings({ 2: { enabled: true, intervals: [{ start: "09:00", end: "17:00" }] } });
    s.overrides = [{ date: "2026-12-15", type: "vacation" }];
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toEqual([]);
  });

  it("date override sick → 0 слотов", () => {
    const s = makeSettings({ 2: { enabled: true, intervals: [{ start: "09:00", end: "17:00" }] } });
    s.overrides = [{ date: "2026-12-15", type: "sick" }];
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toEqual([]);
  });
});

// ─── 3. Интервалы и перерывы ────────────────────────────────────────

describe("generateSlotsForDate — интервалы и перерывы", () => {
  it("1 интервал 09:00-10:00, duration=60 → 1 слот 09:00", () => {
    const s = makeSettings({
      2: { enabled: true, intervals: [{ start: "09:00", end: "10:00" }] },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15"); // Вт
    expect(result.slots).toHaveLength(1);
    expect(result.slots[0].time).toBe("09:00");
  });

  it("1 интервал 09:00-11:00, duration=60 → 2 слота: 09:00, 10:00", () => {
    const s = makeSettings({
      2: { enabled: true, intervals: [{ start: "09:00", end: "11:00" }] },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toHaveLength(2);
    expect(result.slots[0].time).toBe("09:00");
    expect(result.slots[1].time).toBe("10:00");
  });

  it("несколько интервалов", () => {
    const s = makeSettings({
      2: {
        enabled: true,
        intervals: [
          { start: "09:00", end: "11:00" },
          { start: "14:00", end: "16:00" },
        ],
      },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toHaveLength(4);
    expect(result.slots[0].time).toBe("09:00");
    expect(result.slots[1].time).toBe("10:00");
    expect(result.slots[2].time).toBe("14:00");
    expect(result.slots[3].time).toBe("15:00");
  });

  it("перерыв убирает пересекающиеся слоты", () => {
    const s = makeSettings({
      2: {
        enabled: true,
        intervals: [{ start: "09:00", end: "12:00" }],
        breaks: [{ start: "10:00", end: "11:00" }],
      },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    // 09:00-10:00 (не пересекается с 10:00-11:00), 10:00-11:00 (пересекается), 11:00-12:00 (не пересекается)
    // слот 09:00: начало 540, конец 600; перерыв 600-660 → slotEnd(600) == bStart(600) → не пересекается
    // слот 10:00: начало 600, конец 660; перерыв 600-660 → пересекается → убираем
    // слот 11:00: начало 660, конец 720; перерыв 600-660 → slotStart(660) == bEnd(660) → не пересекается
    expect(result.slots).toHaveLength(2);
    expect(result.slots[0].time).toBe("09:00");
    expect(result.slots[1].time).toBe("11:00");
  });

  it("date override extra со своими интервалами открывает выходной", () => {
    const s = makeSettings({ 0: { enabled: false } }); // вс закрыт
    s.overrides = [
      {
        date: "2026-12-13", // вс
        type: "extra",
        intervals: [{ start: "10:00", end: "12:00" }],
        durationMinutes: 30,
      },
    ];
    const result = generateSlotsForDate(s, "2026-12-13");
    expect(result.slots).toHaveLength(4);
    expect(result.slots[0].time).toBe("10:00");
    expect(result.slots[1].time).toBe("10:30");
    expect(result.slots[2].time).toBe("11:00");
    expect(result.slots[3].time).toBe("11:30");
  });
});

// ─── 4. Прошедшее время (timezone Europe/Moscow UTC+3) ──────────────

describe("generateSlotsForDate — фильтрация по московскому времени", () => {
  it("сегодня: фильтрует прошедшие слоты (10:30 MSK → 09:00,10:00 прошли, 11:00 будущий)", () => {
    const s = makeSettings({
      2: { enabled: true, intervals: [{ start: "09:00", end: "12:00" }] },
    });
    s.durationMinutes = 60;
    // 2026-12-15T07:30:00Z = 10:30 MSK
    const now = new Date("2026-12-15T07:30:00Z");
    const result = generateSlotsForDate(s, "2026-12-15", now);
    const available = result.slots.filter((s) => s.available);
    expect(available).toHaveLength(1);
    expect(available[0].time).toBe("11:00");
  });

  it("сегодня: все слоты до текущего времени не available", () => {
    const s = makeSettings({
      2: { enabled: true, intervals: [{ start: "09:00", end: "11:00" }] },
    });
    s.durationMinutes = 60;
    // 2026-12-15T08:00:00Z = 11:00 MSK — 09:00 и 10:00 прошли, 11:00 не влезает (11:00+60 > 11:00)
    const now = new Date("2026-12-15T08:00:00Z");
    const result = generateSlotsForDate(s, "2026-12-15", now);
    expect(result.slots.filter((s) => s.available)).toHaveLength(0);
  });

  it("прошедшая дата → все слоты не available", () => {
    const s = makeSettings({
      1: { enabled: true, intervals: [{ start: "09:00", end: "12:00" }] },
    });
    s.durationMinutes = 60;
    // 2026-12-07 = Пн, now = 2026-12-13 (Вс) — дата в прошлом
    const now = new Date("2026-12-13T12:00:00Z");
    const result = generateSlotsForDate(s, "2026-12-07", now);
    expect(result.slots.filter((s) => s.available)).toHaveLength(0);
  });

  it("будущая дата → все слоты available", () => {
    const s = makeSettings({
      4: { enabled: true, intervals: [{ start: "09:00", end: "11:00" }] },
    });
    s.durationMinutes = 60;
    // 2026-12-17 = Чт, now = 2026-12-13 (Вс) — будущая дата
    const now = new Date("2026-12-13T12:00:00Z");
    const result = generateSlotsForDate(s, "2026-12-17", now);
    expect(result.slots.filter((s) => s.available)).toHaveLength(2);
  });

  it("граница дня по Москве: 23:00 UTC = 02:00 MSK следующего дня", () => {
    const s = makeSettings({
      2: { enabled: true, intervals: [{ start: "09:00", end: "11:00" }] },
    });
    s.durationMinutes = 60;
    // 2026-12-14T23:00:00Z = 2026-12-15 02:00 MSK — уже Вторник по Москве
    const now = new Date("2026-12-14T23:00:00Z");
    const result = generateSlotsForDate(s, "2026-12-15", now);
    // 02:00 MSK, все слоты (09:00, 10:00) в будущем
    expect(result.slots.filter((s) => s.available)).toHaveLength(2);
  });
});

// ─── 5. Валидация дат и времени ─────────────────────────────────────

describe("generateSlotsForDate — валидация", () => {
  it("невалидная дата 2027-02-31 → пустой результат", () => {
    const s = makeSettings({ 1: { enabled: true, intervals: [{ start: "09:00", end: "10:00" }] } });
    const result = generateSlotsForDate(s, "2027-02-31");
    expect(result.slots).toEqual([]);
  });

  it("невалидный формат даты → пустой результат", () => {
    const s = makeSettings();
    const result = generateSlotsForDate(s, "not-a-date");
    expect(result.slots).toEqual([]);
  });

  it("интервал с некорректным временем пропускается", () => {
    const s = makeSettings({
      2: {
        enabled: true,
        intervals: [
          { start: "25:00", end: "26:00" }, // невалидно
          { start: "09:00", end: "10:00" }, // валидно
        ],
      },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toHaveLength(1);
    expect(result.slots[0].time).toBe("09:00");
  });

  it("перерыв с некорректным временем игнорируется", () => {
    const s = makeSettings({
      2: {
        enabled: true,
        intervals: [{ start: "09:00", end: "12:00" }],
        breaks: [{ start: "99:99", end: "100:00" }], // невалидно
      },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toHaveLength(3); // все 3 слота, т.к. перерыв проигнорирован
  });

  it("start >= end в интервале → слоты не генерируются", () => {
    const s = makeSettings({
      2: {
        enabled: true,
        intervals: [{ start: "10:00", end: "09:00" }], // end < start
      },
    });
    s.durationMinutes = 60;
    const result = generateSlotsForDate(s, "2026-12-15");
    expect(result.slots).toEqual([]);
  });
});

// ─── 6. Zod-схема ───────────────────────────────────────────────────

describe("scheduleSettingsSchema", () => {
  it("валидирует корректные настройки", () => {
    const data = {
      durationMinutes: 60,
      days: {
        "0": { enabled: true, intervals: [], breaks: [] },
        "1": { enabled: false, intervals: [], breaks: [] },
        "2": { enabled: true, intervals: [{ start: "09:00", end: "10:00" }], breaks: [] },
        "3": { enabled: false, intervals: [], breaks: [] },
        "4": { enabled: true, intervals: [], breaks: [] },
        "5": { enabled: false, intervals: [], breaks: [] },
        "6": { enabled: true, intervals: [], breaks: [] },
      },
      overrides: [],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it("отклоняет durationMinutes < 10", () => {
    const data = {
      durationMinutes: 5,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it("отклоняет durationMinutes > 120", () => {
    const data = {
      durationMinutes: 150,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it("отклоняет неверный формат времени (9:00 вместо 09:00)", () => {
    const data = {
      durationMinutes: 60,
      days: {
        "0": { enabled: true, intervals: [{ start: "9:00", end: "10:00" }], breaks: [] },
        "1": { enabled: false, intervals: [], breaks: [] },
        "2": { enabled: false, intervals: [], breaks: [] },
        "3": { enabled: false, intervals: [], breaks: [] },
        "4": { enabled: false, intervals: [], breaks: [] },
        "5": { enabled: false, intervals: [], breaks: [] },
        "6": { enabled: false, intervals: [], breaks: [] },
      },
      overrides: [],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it("отклоняет часы > 23", () => {
    const data = {
      durationMinutes: 60,
      days: {
        "0": { enabled: true, intervals: [{ start: "24:00", end: "25:00" }], breaks: [] },
        "1": { enabled: false, intervals: [], breaks: [] },
        "2": { enabled: false, intervals: [], breaks: [] },
        "3": { enabled: false, intervals: [], breaks: [] },
        "4": { enabled: false, intervals: [], breaks: [] },
        "5": { enabled: false, intervals: [], breaks: [] },
        "6": { enabled: false, intervals: [], breaks: [] },
      },
      overrides: [],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });

  it("валидирует override extra с интервалами", () => {
    const data = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [
        {
          date: "2026-12-20",
          type: "extra",
          intervals: [{ start: "10:00", end: "14:00" }],
          durationMinutes: 30,
        },
      ],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(true);
  });

  it("отклоняет override с невалидной датой", () => {
    const data = {
      durationMinutes: 60,
      days: Object.fromEntries(
        [0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { enabled: false, intervals: [], breaks: [] }])
      ),
      overrides: [{ date: "2026-13-01", type: "closed" }],
    };
    const result = scheduleSettingsSchema.safeParse(data);
    expect(result.success).toBe(false);
  });
});
