import { describe, it, expect } from "vitest";
import { getPeriodInfo } from "../src/lib/marketing/period";

describe("getPeriodInfo", () => {
  it("returns correct period info for 7d", () => {
    const pi = getPeriodInfo("7d");
    expect(pi.key).toBe("7d");
    expect(pi.currentStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pi.currentEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pi.previousStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(pi.previousEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // Current period should be exactly 7 calendar days (today + 6 previous days)
    const curStart = new Date(pi.currentStart).getTime();
    const curEnd = new Date(pi.currentEnd).getTime();
    const diffDays = (curEnd - curStart) / 86400000;
    expect(diffDays).toBe(6);
  });

  it("returns correct period info for 30d", () => {
    const pi = getPeriodInfo("30d");
    expect(pi.key).toBe("30d");
    const curStart = new Date(pi.currentStart).getTime();
    const curEnd = new Date(pi.currentEnd).getTime();
    const diffDays = (curEnd - curStart) / 86400000;
    expect(diffDays).toBe(29);
  });

  it("returns correct period info for 90d", () => {
    const pi = getPeriodInfo("90d");
    expect(pi.key).toBe("90d");
  });

  it("previous period ends before current period starts", () => {
    const pi = getPeriodInfo("30d");
    const prevEnd = new Date(pi.previousEnd).getTime();
    const curStart = new Date(pi.currentStart).getTime();
    expect(prevEnd).toBeLessThan(curStart);
  });
});
