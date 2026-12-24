import type { MarketingPeriod, PeriodInfo } from "./types";

function moscowCalendarDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Shift a YYYY-MM-DD calendar date without depending on the host machine timezone. */
function shiftCalendarDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function getPeriodInfo(period: MarketingPeriod, now: Date = new Date()): PeriodInfo {
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;

  // Reporting periods are Moscow calendar days. Using toISOString() directly here
  // shifts the date boundary to UTC and drops the final Moscow hours after 21:00 UTC.
  const currentEnd = moscowCalendarDate(now);
  const currentStart = shiftCalendarDate(currentEnd, -(days - 1));
  const previousEnd = shiftCalendarDate(currentStart, -1);
  const previousStart = shiftCalendarDate(previousEnd, -(days - 1));

  return { key: period, currentStart, currentEnd, previousStart, previousEnd };
}

export function periodDays(p: MarketingPeriod): number {
  return p === "7d" ? 7 : p === "30d" ? 30 : 90;
}
