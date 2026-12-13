import { describe, it, expect } from "vitest";
import { escCsv } from "../src/lib/marketing/export";
import { parsePaidValue } from "../src/lib/marketing/conversions";
import { normaliseSource, metricValue, matchGoalName } from "../src/lib/marketing/metrika";

describe("CSV injection protection (escCsv)", () => {
  it("prefixes = with single quote", () => expect(escCsv("=SUM(A1:A10)")).toBe("'=SUM(A1:A10)"));
  it("prefixes + with single quote", () => expect(escCsv("+SUM(A1:A10)")).toBe("'+SUM(A1:A10)"));
  it("prefixes - with single quote", () => expect(escCsv("-1+1")).toBe("'-1+1"));
  it("prefixes @ with single quote", () => expect(escCsv("@DDE")).toBe("'@DDE"));
  it("prefixes tab with single quote", () => expect(escCsv("\tDDE")).toBe("'\tDDE"));
  it("prefixes \\r with single quote", () => expect(escCsv("\rDDE")).toBe("'\rDDE"));
  it("wraps commas in quotes", () => expect(escCsv("hello,world")).toBe('"hello,world"'));
  it("escapes double quotes inside", () => expect(escCsv('he"llo')).toBe('"he""llo"'));
  it("wraps newlines in quotes", () => expect(escCsv("line1\nline2")).toBe('"line1\nline2"'));
  it("returns plain strings unchanged", () => expect(escCsv("hello")).toBe("hello"));
  it("handles numbers", () => expect(escCsv(42)).toBe("42"));
  it("handles null", () => expect(escCsv(null)).toBe(""));
  it("handles undefined", () => expect(escCsv(undefined)).toBe(""));
});

describe("conversion math (metricValue)", () => {
  it("calculates positive change", () => {
    const m = metricValue(150, 100);
    expect(m.current).toBe(150);
    expect(m.previous).toBe(100);
    expect(m.changePct).toBe(50);
  });

  it("calculates negative change", () => {
    const m = metricValue(50, 100);
    expect(m.changePct).toBe(-50);
  });

  it("returns null when previous is 0", () => {
    expect(metricValue(50, 0).changePct).toBeNull();
  });

  it("returns null when previous is null", () => {
    expect(metricValue(50, null).changePct).toBeNull();
  });

  it("returns null when current is null", () => {
    expect(metricValue(null, 100).changePct).toBeNull();
  });

  it("rounds to one decimal place", () => {
    expect(metricValue(33, 100).changePct).toBe(-67);
  });

  it("handles zero change", () => {
    expect(metricValue(100, 100).changePct).toBe(0);
  });
});

describe("paid record parsing (parsePaidValue)", () => {
  // true/"true" = payment creation marker, NOT successful payment
  // JSON webhook with status/state = completed|succeeded|paid = successful

  it("parses boolean true as NOT completed (creation marker)", () => {
    expect(parsePaidValue(true).completed).toBe(false);
  });

  it("parses string 'true' as NOT completed (creation marker)", () => {
    expect(parsePaidValue("true").completed).toBe(false);
  });

  it("parses boolean false as not completed", () => {
    expect(parsePaidValue(false).completed).toBe(false);
  });

  it("parses JSON with status completed", () => {
    expect(parsePaidValue('{"status":"completed"}').completed).toBe(true);
  });

  it("parses JSON with status succeeded", () => {
    expect(parsePaidValue('{"status":"succeeded"}').completed).toBe(true);
  });

  it("parses JSON with status paid", () => {
    expect(parsePaidValue('{"status":"paid"}').completed).toBe(true);
  });

  it("parses JSON with state completed", () => {
    expect(parsePaidValue('{"state":"completed"}').completed).toBe(true);
  });

  it("parses JSON with status pending as not completed", () => {
    expect(parsePaidValue('{"status":"pending"}').completed).toBe(false);
  });

  it("handles non-JSON string as not completed", () => {
    expect(parsePaidValue("random").completed).toBe(false);
  });

  it("handles null as not completed", () => {
    expect(parsePaidValue(null).completed).toBe(false);
  });

  it("handles object with completed status", () => {
    expect(parsePaidValue({ status: "completed" }).completed).toBe(true);
  });
});

describe("Source name normalisation (normaliseSource)", () => {
  it("normalises 'search' to search", () => {
    expect(normaliseSource("search").id).toBe("search");
  });

  it("normalises Russian 'поисковые системы' to search", () => {
    expect(normaliseSource("поисковые системы").id).toBe("search");
  });

  it("normalises 'organic' to search", () => {
    expect(normaliseSource("organic").id).toBe("search");
  });

  it("normalises 'direct' to direct", () => {
    expect(normaliseSource("direct").id).toBe("direct");
  });

  it("normalises Russian 'прямые заходы' to direct", () => {
    expect(normaliseSource("прямые заходы").id).toBe("direct");
  });

  it("normalises 'social' to social", () => {
    expect(normaliseSource("social").id).toBe("social");
  });

  it("normalises Russian 'соцсети' to social", () => {
    expect(normaliseSource("соцсети").id).toBe("social");
  });

  it("normalises 'ad' to ad", () => {
    expect(normaliseSource("ad").id).toBe("ad");
  });

  it("normalises 'yandex direct' to ad", () => {
    expect(normaliseSource("yandex direct").id).toBe("ad");
  });

  it("normalises 'referral' to referral", () => {
    expect(normaliseSource("referral").id).toBe("referral");
  });

  it("normalises unknown source to cleaned id", () => {
    expect(normaliseSource("Custom Source").id).toBe("custom_source");
  });
});

describe("Goal name matching (matchGoalName)", () => {
  it("matches exact phone_click", () => {
    expect(matchGoalName("phone_click")).toBe("phone_click");
  });

  it("matches exact phone click with space", () => {
    expect(matchGoalName("phone click")).toBe("phone_click");
  });

  it("matches exact booking_submit", () => {
    expect(matchGoalName("booking_submit")).toBe("booking_submit");
  });

  it("matches exact booking submit with space", () => {
    expect(matchGoalName("booking submit")).toBe("booking_submit");
  });

  it("matches new booking and payment goals exactly", () => {
    expect(matchGoalName("booking_attempt")).toBe("booking_attempt");
    expect(matchGoalName("booking_created")).toBe("booking_created");
    expect(matchGoalName("payment_succeeded")).toBe("payment_succeeded");
  });

  it("returns null for fuzzy телефон", () => {
    expect(matchGoalName("Нажатие на телефон")).toBeNull();
  });

  it("returns null for fuzzy бронирование", () => {
    expect(matchGoalName("Бронирование")).toBeNull();
  });

  it("returns null for unrelated name", () => {
    expect(matchGoalName("Page View")).toBeNull();
  });

  it("returns null for empty string", () => {
    expect(matchGoalName("")).toBeNull();
  });
});
