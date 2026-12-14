"use client";

import Link from "next/link";
import { useState, useEffect, useCallback } from "react";
import { cn } from "@/lib/utils";
import {
  addDaysToDateString,
  generateSlotsForDate,
  getDayOfWeekForDate,
  getMoscowDateString,
} from "@/lib/schedule";

// ─── Типы (клиентская копия) ────────────────────────────────────────

interface WorkingInterval {
  start: string;
  end: string;
}

interface BreakSlot {
  start: string;
  end: string;
}

interface DayConfig {
  enabled: boolean;
  intervals: WorkingInterval[];
  breaks: BreakSlot[];
  durationMinutes?: number;
}

type OverrideType = "closed" | "vacation" | "sick" | "extra";

interface DateOverride {
  date: string;
  type: OverrideType;
  intervals?: WorkingInterval[];
  breaks?: BreakSlot[];
  durationMinutes?: number;
}

interface ScheduleSettings {
  durationMinutes: number;
  days: Record<number, DayConfig>;
  overrides: DateOverride[];
}

interface OccupiedSlot {
  date: string;
  time: string;
  bookingId: string;
}

const DAY_NAMES: Record<number, string> = {
  0: "Вс",
  1: "Пн",
  2: "Вт",
  3: "Ср",
  4: "Чт",
  5: "Пт",
  6: "Сб",
};

const DAY_FULL: Record<number, string> = {
  0: "Воскресенье",
  1: "Понедельник",
  2: "Вторник",
  3: "Среда",
  4: "Четверг",
  5: "Пятница",
  6: "Суббота",
};

const OVERRIDE_LABELS: Record<OverrideType, string> = {
  closed: "Закрыто",
  vacation: "Отпуск",
  sick: "Больничный",
  extra: "Доп. приём",
};

// ─── Компонент ──────────────────────────────────────────────────────

export default function AdminSchedulePage() {
  const [settings, setSettings] = useState<ScheduleSettings | null>(null);
  const [occupied, setOccupied] = useState<OccupiedSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<OccupiedSlot[] | null>(null);

  // Новая запись override
  const [newOverride, setNewOverride] = useState<DateOverride>({
    date: "",
    type: "closed",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/schedule");
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Ошибка загрузки");
      }
      const data = await res.json();
      setSettings(data.settings);
      setOccupied(data.occupied || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // ─── Обновление дня ────────────────────────────────────────────────

  function updateDay(day: number, patch: Partial<DayConfig>) {
    if (!settings) return;
    setSettings({
      ...settings,
      days: {
        ...settings.days,
        [day]: { ...settings.days[day], ...patch },
      },
    });
  }

  function addInterval(day: number) {
    if (!settings) return;
    const dayConf = settings.days[day];
    updateDay(day, {
      intervals: [...dayConf.intervals, { start: "09:00", end: "10:00" }],
    });
  }

  function updateInterval(day: number, idx: number, field: "start" | "end", value: string) {
    if (!settings) return;
    const intervals = [...settings.days[day].intervals];
    intervals[idx] = { ...intervals[idx], [field]: value };
    updateDay(day, { intervals });
  }

  function removeInterval(day: number, idx: number) {
    if (!settings) return;
    const intervals = settings.days[day].intervals.filter((_, i) => i !== idx);
    updateDay(day, { intervals });
  }

  function addBreak(day: number) {
    if (!settings) return;
    const dayConf = settings.days[day];
    updateDay(day, {
      breaks: [...dayConf.breaks, { start: "13:00", end: "14:00" }],
    });
  }

  function updateBreak(day: number, idx: number, field: "start" | "end", value: string) {
    if (!settings) return;
    const breaks = [...settings.days[day].breaks];
    breaks[idx] = { ...breaks[idx], [field]: value };
    updateDay(day, { breaks });
  }

  function removeBreak(day: number, idx: number) {
    if (!settings) return;
    const breaks = settings.days[day].breaks.filter((_, i) => i !== idx);
    updateDay(day, { breaks });
  }

  // ─── Overrides ─────────────────────────────────────────────────────

  function addOverride() {
    if (!settings || !newOverride.date) return;
    setSettings({
      ...settings,
      overrides: [...settings.overrides, { ...newOverride }],
    });
    setNewOverride({ date: "", type: "closed" });
  }

  function removeOverride(idx: number) {
    if (!settings) return;
    setSettings({
      ...settings,
      overrides: settings.overrides.filter((_, i) => i !== idx),
    });
  }

  function updateOverride(
    idx: number,
    field: keyof DateOverride,
    value: string | WorkingInterval[] | BreakSlot[] | number | undefined
  ) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    overrides[idx] = { ...overrides[idx], [field]: value };
    setSettings({ ...settings, overrides });
  }
  // ─── Override intervals & breaks ────────────────────────────────────
  function addOverrideInterval(ovIdx: number) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    ov.intervals = [...(ov.intervals || []), { start: "09:00", end: "10:00" }];
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }
  function updateOverrideInterval(ovIdx: number, intIdx: number, field: "start" | "end", value: string) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    const intervals = [...(ov.intervals || [])];
    intervals[intIdx] = { ...intervals[intIdx], [field]: value };
    ov.intervals = intervals;
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }
  function removeOverrideInterval(ovIdx: number, intIdx: number) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    ov.intervals = (ov.intervals || []).filter((_, i) => i !== intIdx);
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }
  function addOverrideBreak(ovIdx: number) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    ov.breaks = [...(ov.breaks || []), { start: "13:00", end: "14:00" }];
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }
  function updateOverrideBreak(ovIdx: number, brIdx: number, field: "start" | "end", value: string) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    const breaks = [...(ov.breaks || [])];
    breaks[brIdx] = { ...breaks[brIdx], [field]: value };
    ov.breaks = breaks;
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }
  function removeOverrideBreak(ovIdx: number, brIdx: number) {
    if (!settings) return;
    const overrides = [...settings.overrides];
    const ov = { ...overrides[ovIdx] };
    ov.breaks = (ov.breaks || []).filter((_, i) => i !== brIdx);
    overrides[ovIdx] = ov;
    setSettings({ ...settings, overrides });
  }

  // ─── Сохранение ────────────────────────────────────────────────────

  async function handleSave() {
    if (!settings) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    setConflicts(null);

    try {
      const res = await fetch("/api/admin/schedule", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 409) {
        setConflicts(data.conflicts || []);
        setError(data.error || "Конфликт с оплаченными записями");
        return;
      }

      if (!res.ok) {
        throw new Error(data.error || "Ошибка сохранения");
      }

      setSuccess("Расписание сохранено");
      load(); // перезагружаем занятые слоты
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения");
    } finally {
      setSaving(false);
    }
  }

  // ─── Рендер ────────────────────────────────────────────────────────

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="text-ink/40">Загрузка...</div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="text-center py-12">
        <p className="text-ink/40">Не удалось загрузить настройки</p>
        <button onClick={load} className="mt-4 text-sm text-pine underline">
          Повторить
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <h1 className="font-serif text-2xl text-pine">Расписание</h1>
          <Link href="/admin" className="text-sm text-pine underline">Все разделы</Link>
          <Link href="/admin/requests" className="text-sm text-pine underline">Обращения</Link>
        </div>
        <button
          onClick={handleSave}
          disabled={saving}
          className={cn(
            "px-4 py-2 text-sm rounded transition-colors",
            saving
              ? "bg-porcelain text-ink/40 cursor-not-allowed"
              : "bg-pine text-cream hover:bg-spruce"
          )}
        >
          {saving ? "Сохранение..." : "Сохранить"}
        </button>
      </div>

      {error && (
        <div className="p-3 bg-amber-50 border border-gold-dark/30 rounded text-sm text-gold-dark">
          {error}
          {conflicts && conflicts.length > 0 && (
            <ul className="mt-2 space-y-1">
              {conflicts.map((c) => (
                <li key={c.bookingId}>
                  {c.date} в {c.time} — бронь {c.bookingId}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {success && (
        <div className="p-3 bg-sage/50 border border-sage rounded text-sm text-pine">
          {success}
        </div>
      )}

      {/* ─── Длительность слота ──────────────────────────────────────── */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-2">Длительность приёма</h2>
        <div className="flex items-center gap-3">
          <input
            type="number"
            min={10}
            max={120}
            step={5}
            value={settings.durationMinutes}
            onChange={(e) =>
              setSettings({ ...settings, durationMinutes: Math.max(10, Number(e.target.value)) })
            }
            className="w-20 px-2 py-1 border border-sage rounded text-sm bg-white"
          />
          <span className="text-sm text-ink/50">минут</span>
        </div>
      </section>

      {/* ─── Дни недели ─────────────────────────────────────────────── */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Дни недели</h2>
        <div className="space-y-4">
          {[0, 1, 2, 3, 4, 5, 6].map((day) => {
            const dayConf = settings.days[day] || {
              enabled: day !== 1 && day !== 3 && day !== 5,
              intervals: [],
              breaks: [],
            };
            return (
              <div
                key={day}
                className={cn(
                  "border border-sage rounded p-4",
                  !dayConf.enabled && "opacity-50"
                )}
              >
                <div className="flex items-center justify-between mb-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={dayConf.enabled}
                      onChange={(e) => updateDay(day, { enabled: e.target.checked })}
                      className="accent-pine"
                    />
                    <span className="font-medium text-sm text-ink">
                      {DAY_FULL[day]}
                    </span>
                  </label>
                  {dayConf.enabled && (
                    <div className="flex gap-2">
                      <button
                        onClick={() => addInterval(day)}
                        className="text-xs text-pine underline"
                      >
                        + Интервал
                      </button>
                      <button
                        onClick={() => addBreak(day)}
                        className="text-xs text-pine underline"
                      >
                        + Перерыв
                      </button>
                    </div>
                  )}
                </div>

                {dayConf.enabled && (
                  <>
                    {/* duration для дня */}
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-xs text-ink/50">Длительность:</span>
                      <input
                        type="number"
                        min={10}
                        max={120}
                        step={5}
                        value={dayConf.durationMinutes ?? ""}
                        placeholder="общая"
                        onChange={(e) =>
                          updateDay(day, {
                            durationMinutes: e.target.value
                              ? Math.max(10, Number(e.target.value))
                              : undefined,
                          })
                        }
                        className="w-16 px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                      />
                      <span className="text-xs text-ink/40">мин</span>
                    </div>

                    {/* Интервалы */}
                    {dayConf.intervals.map((int, idx) => (
                      <div key={idx} className="flex items-center gap-2 mb-1.5">
                        <span className="text-xs text-ink/40 w-16">Интервал:</span>
                        <input
                          type="time"
                          value={int.start}
                          onChange={(e) => updateInterval(day, idx, "start", e.target.value)}
                          className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                        />
                        <span className="text-xs text-ink/40">—</span>
                        <input
                          type="time"
                          value={int.end}
                          onChange={(e) => updateInterval(day, idx, "end", e.target.value)}
                          className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                        />
                        <button
                          onClick={() => removeInterval(day, idx)}
                          className="text-xs text-ink/30 hover:text-red-500 ml-1"
                        >
                          ✕
                        </button>
                      </div>
                    ))}

                    {/* Перерывы */}
                    {dayConf.breaks.map((br, idx) => (
                      <div key={idx} className="flex items-center gap-2 mb-1.5">
                        <span className="text-xs text-ink/40 w-16">Перерыв:</span>
                        <input
                          type="time"
                          value={br.start}
                          onChange={(e) => updateBreak(day, idx, "start", e.target.value)}
                          className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                        />
                        <span className="text-xs text-ink/40">—</span>
                        <input
                          type="time"
                          value={br.end}
                          onChange={(e) => updateBreak(day, idx, "end", e.target.value)}
                          className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                        />
                        <button
                          onClick={() => removeBreak(day, idx)}
                          className="text-xs text-ink/30 hover:text-red-500 ml-1"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ─── Date Overrides ─────────────────────────────────────────── */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Переопределения дат</h2>

        {/* Форма добавления */}
        <div className="flex flex-wrap items-center gap-3 mb-4 p-3 border border-sage rounded bg-porcelain/50">
          <input
            type="date"
            value={newOverride.date}
            onChange={(e) => setNewOverride({ ...newOverride, date: e.target.value })}
            className="px-2 py-1 border border-sage rounded text-sm bg-white"
          />
          <select
            value={newOverride.type}
            onChange={(e) =>
              setNewOverride({ ...newOverride, type: e.target.value as OverrideType })
            }
            className="px-2 py-1 border border-sage rounded text-sm bg-white"
          >
            {(["closed", "vacation", "sick", "extra"] as OverrideType[]).map((t) => (
              <option key={t} value={t}>
                {OVERRIDE_LABELS[t]}
              </option>
            ))}
          </select>
          <button
            onClick={addOverride}
            disabled={!newOverride.date}
            className="px-3 py-1 text-sm bg-pine text-cream rounded hover:bg-spruce disabled:opacity-40"
          >
            Добавить
          </button>
        </div>

        {/* Список override-ов */}
        {settings.overrides.length === 0 ? (
          <div className="text-sm text-ink/40 py-2">Нет переопределений</div>
        ) : (
          <div className="space-y-1">
            {settings.overrides.map((ov, idx) => (
              <div
                key={idx}
                className="flex flex-wrap items-center gap-2 border-t border-sage py-2"
              >
                <span className="text-sm text-ink min-w-[100px]">{ov.date}</span>
                <span
                  className={cn(
                    "text-xs px-1.5 py-0.5 rounded",
                    ov.type === "extra"
                      ? "bg-sage text-pine"
                      : "bg-amber-50 text-gold-dark"
                  )}
                >
                  {OVERRIDE_LABELS[ov.type]}
                </span>
                {ov.type === "extra" && (
                  <>
                    <div className="flex flex-col gap-1 w-full mt-1">
                      {/* Duration */}
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-ink/50">Длительность:</span>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          step={5}
                          value={ov.durationMinutes ?? ""}
                          placeholder="общая"
                          onChange={(e) =>
                            updateOverride(idx, "durationMinutes", e.target.value ? Number(e.target.value) : undefined)
                          }
                          className="w-14 px-1 py-0.5 border border-sage rounded text-xs bg-white"
                        />
                        <span className="text-xs text-ink/40">мин</span>
                        <button
                          onClick={() => addOverrideInterval(idx)}
                          className="text-xs text-pine underline ml-2"
                        >
                          + Интервал
                        </button>
                        <button
                          onClick={() => addOverrideBreak(idx)}
                          className="text-xs text-pine underline"
                        >
                          + Перерыв
                        </button>
                      </div>
                      {/* Intervals */}
                      {(ov.intervals || []).map((int, intIdx) => (
                        <div key={intIdx} className="flex items-center gap-2">
                          <span className="text-xs text-ink/40 w-16">Интервал:</span>
                          <input
                            type="time"
                            value={int.start}
                            onChange={(e) => updateOverrideInterval(idx, intIdx, "start", e.target.value)}
                            className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                          />
                          <span className="text-xs text-ink/40">—</span>
                          <input
                            type="time"
                            value={int.end}
                            onChange={(e) => updateOverrideInterval(idx, intIdx, "end", e.target.value)}
                            className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                          />
                          <button
                            onClick={() => removeOverrideInterval(idx, intIdx)}
                            className="text-xs text-ink/30 hover:text-red-500"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      {/* Breaks */}
                      {(ov.breaks || []).map((br, brIdx) => (
                        <div key={brIdx} className="flex items-center gap-2">
                          <span className="text-xs text-ink/40 w-16">Перерыв:</span>
                          <input
                            type="time"
                            value={br.start}
                            onChange={(e) => updateOverrideBreak(idx, brIdx, "start", e.target.value)}
                            className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                          />
                          <span className="text-xs text-ink/40">—</span>
                          <input
                            type="time"
                            value={br.end}
                            onChange={(e) => updateOverrideBreak(idx, brIdx, "end", e.target.value)}
                            className="px-1.5 py-0.5 border border-sage rounded text-xs bg-white"
                          />
                          <button
                            onClick={() => removeOverrideBreak(idx, brIdx)}
                            className="text-xs text-ink/30 hover:text-red-500"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
                <button
                  onClick={() => removeOverride(idx)}
                  className="text-xs text-ink/30 hover:text-red-500 ml-auto"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </section>


      {/* ─── Календарь на 30 дней ──────────────────────────────────── */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Календарь на 30 дней</h2>
        <CalendarOverview settings={settings} occupied={occupied} />
      </section>

      {/* ─── Занятые слоты ──────────────────────────────────────────── */}
      <section>
        <h2 className="font-serif text-lg text-pine mb-3">Занятые слоты</h2>
        {occupied.length === 0 ? (
          <div className="text-sm text-ink/40 py-2">Нет занятых слотов</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-sage text-left text-ink/50">
                  <th className="py-2 pr-4 font-medium">Дата</th>
                  <th className="py-2 pr-4 font-medium">Время</th>
                  <th className="py-2 font-medium">ID брони</th>
                </tr>
              </thead>
              <tbody>
                {occupied.map((slot) => (
                  <tr key={slot.bookingId} className="border-b border-sage/50">
                    <td className="py-2 pr-4 text-ink">{slot.date}</td>
                    <td className="py-2 pr-4 text-ink">{slot.time}</td>
                    <td className="py-2 text-ink/60 font-mono text-xs">{slot.bookingId}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
// ─── CalendarOverview ──────────────────────────────────────────────────────
/** Форматирует день недели для календаря */
function calendarDayName(dateStr: string): string {
  return DAY_NAMES[getDayOfWeekForDate(dateStr)] || "";
}
/** Определяет статус дня: override > weekly */
function dayStatus(
  dateStr: string,
  settings: ScheduleSettings
): { status: string; label: string } {
  const override = settings.overrides.find((o) => o.date === dateStr);
  if (override) {
    return { status: override.type, label: OVERRIDE_LABELS[override.type] };
  }
  const dayOfWeek = getDayOfWeekForDate(dateStr);
  const dayConf = settings.days[dayOfWeek];
  if (dayConf?.enabled) {
    return { status: "weekly", label: "Приём" };
  }
  return { status: "closed", label: "Закрыто" };
}
function CalendarOverview({
  settings,
  occupied,
}: {
  settings: ScheduleSettings;
  occupied: OccupiedSlot[];
}) {
  const today = getMoscowDateString(new Date());
  const days: { date: string; status: string; label: string; slots: number; occupiedCount: number }[] = [];
  for (let i = 0; i < 30; i++) {
    const dateStr = addDaysToDateString(today, i);
    const { status, label } = dayStatus(dateStr, settings);
    let slots = 0;
    if (status === "extra" || status === "weekly") {
      try {
        const result = generateSlotsForDate(settings, dateStr);
        slots = result.slots.length;
      } catch {
        // ignore
      }
    }
    const occupiedCount = occupied.filter((o) => o.date === dateStr).length;
    days.push({ date: dateStr, status, label, slots, occupiedCount });
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-sage text-left text-ink/50">
            <th className="py-1.5 pr-2 font-medium">Дата</th>
            <th className="py-1.5 pr-2 font-medium">День</th>
            <th className="py-1.5 pr-2 font-medium">Статус</th>
            <th className="py-1.5 pr-2 font-medium text-right">Слоты</th>
            <th className="py-1.5 font-medium text-right">Занято</th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr
              key={day.date}
              className={cn(
                "border-b border-sage/30",
                day.status === "closed" || day.status === "vacation" || day.status === "sick"
                  ? "text-ink/30"
                  : "text-ink"
              )}
            >
              <td className="py-1.5 pr-2 whitespace-nowrap">{day.date}</td>
              <td className="py-1.5 pr-2">{calendarDayName(day.date)}</td>
              <td className="py-1.5 pr-2">
                <span
                  className={cn(
                    "inline-block px-1 py-0.5 rounded text-[10px] leading-tight",
                    day.status === "extra"
                      ? "bg-sage text-pine"
                      : day.status === "weekly"
                      ? "bg-porcelain text-ink/60"
                      : "bg-amber-50 text-gold-dark"
                  )}
                >
                  {day.label}
                </span>
              </td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{day.slots}</td>
              <td className="py-1.5 text-right tabular-nums">
                {day.occupiedCount > 0 ? (
                  <span className="text-pine font-medium">{day.occupiedCount}</span>
                ) : (
                  <span className="text-ink/20">0</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
