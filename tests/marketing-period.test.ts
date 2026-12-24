import { describe, expect, it } from "vitest";
import { getPeriodInfo } from "../src/lib/marketing/period";

describe("getPeriodInfo", () => {
  it("uses Moscow calendar date after the UTC day has rolled over", () => {
    const now = new Date("2026-12-23T21:30:00.000Z");
    expect(getPeriodInfo("30d", now)).toEqual({
      key: "30d",
      currentStart: "2026-11-25",
      currentEnd: "2026-12-24",
      previousStart: "2026-10-26",
      previousEnd: "2026-11-24",
    });
  });

  it("keeps the previous period adjacent and equal in length", () => {
    const info = getPeriodInfo("7d", new Date("2026-06-10T12:00:00.000Z"));
    expect(info.currentStart).toBe("2026-06-04");
    expect(info.currentEnd).toBe("2026-06-10");
    expect(info.previousEnd).toBe("2026-06-03");
    expect(info.previousStart).toBe("2026-05-28");
  });
});
