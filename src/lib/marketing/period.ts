import type { MarketingPeriod, PeriodInfo } from "./types";

export function getPeriodInfo(period: MarketingPeriod): PeriodInfo {
  const now = new Date();
  const days = period === "7d" ? 7 : period === "30d" ? 30 : 90;

  const currentEnd = now.toISOString().split("T")[0];
  // N календарных дней включительно: today + N-1 предыдущих
  const currentStart = new Date(now.getTime() - (days - 1) * 86400000).toISOString().split("T")[0];
  // Previous period: same length ending the day before currentStart
  const previousEnd = new Date(now.getTime() - days * 86400000).toISOString().split("T")[0];
  const previousStart = new Date(now.getTime() - (2 * days - 1) * 86400000).toISOString().split("T")[0];

  return { key: period, currentStart, currentEnd, previousStart, previousEnd };
}

export function periodDays(p: MarketingPeriod): number {
  return p === "7d" ? 7 : p === "30d" ? 30 : 90;
}
