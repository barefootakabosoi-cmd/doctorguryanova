import { describe, it, expect } from "vitest";
import { geoCheckInputSchema, safeParseRedisJson, type GeoCheckInput } from "../src/lib/geo/geo-data";

describe("geoCheckInputSchema", () => {
  const validInput: GeoCheckInput = {
    provider: "chatgpt",
    query: "невролог москва консультация",
    checkedAt: "2026-12-13T10:00:00.000Z",
    siteMentioned: true,
    doctorMentioned: false,
    siteLinked: true,
    sourceUrls: ["https://example.com/page"],
    competingSources: ["Другая клиника"],
    accuracy: "correct",
    notes: "Тестовая проверка",
  };

  it("accepts valid input", () => {
    const result = geoCheckInputSchema.safeParse(validInput);
    expect(result.success).toBe(true);
  });

  it("rejects invalid provider", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, provider: "invalid" });
    expect(result.success).toBe(false);
  });

  it("rejects empty query", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, query: "" });
    expect(result.success).toBe(false);
  });

  it("rejects query over 500 chars", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, query: "x".repeat(501) });
    expect(result.success).toBe(false);
  });

  it("rejects non-HTTPS source URL", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      sourceUrls: ["http://example.com/page"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects invalid datetime", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, checkedAt: "not-a-date" });
    expect(result.success).toBe(false);
  });

  it("rejects notes over 2000 chars", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, notes: "x".repeat(2001) });
    expect(result.success).toBe(false);
  });

  it("rejects email in notes (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      notes: "contact me at test@example.com please",
    });
    expect(result.success).toBe(false);
  });

  it("rejects phone in notes (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      notes: "call +7 999 123 45 67 for details",
    });
    expect(result.success).toBe(false);
  });

  it("rejects phone in notes with dashes (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      notes: "phone 8-999-123-45-67",
    });
    expect(result.success).toBe(false);
  });

  it("rejects too many source URLs", () => {
    const urls = Array.from({ length: 21 }, (_, i) => `https://example.com/page${i}`);
    const result = geoCheckInputSchema.safeParse({ ...validInput, sourceUrls: urls });
    expect(result.success).toBe(false);
  });

  it("rejects too many competing sources", () => {
    const comps = Array.from({ length: 21 }, (_, i) => `Конкурент ${i}`);
    const result = geoCheckInputSchema.safeParse({ ...validInput, competingSources: comps });
    expect(result.success).toBe(false);
  });

  it("rejects source URL over 2048 chars", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      sourceUrls: [`https://example.com/${"x".repeat(2040)}`],
    });
    expect(result.success).toBe(false);
  });

  it("accepts missing optional notes", () => {
    const { notes, ...withoutNotes } = validInput;
    const result = geoCheckInputSchema.safeParse(withoutNotes);
    expect(result.success).toBe(true);
  });

  it("accepts empty sourceUrls and competingSources (defaults to [])", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      sourceUrls: undefined,
      competingSources: undefined,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.sourceUrls).toEqual([]);
      expect(result.data.competingSources).toEqual([]);
    }
  });

  it("rejects invalid accuracy value", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, accuracy: "maybe" });
    expect(result.success).toBe(false);
  });

  it("rejects boolean as siteMentioned being non-boolean", () => {
    const result = geoCheckInputSchema.safeParse({ ...validInput, siteMentioned: "yes" });
    expect(result.success).toBe(false);
  });

  it("accepts notes without PII", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      notes: "Ответ неполный, нет упоминания методов лечения",
    });
    expect(result.success).toBe(true);
  });

  it("rejects query with email (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      query: "contact test@example.com for consultation",
    });
    expect(result.success).toBe(false);
  });

  it("rejects query with phone (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      query: "call +7-999-123-45-67",
    });
    expect(result.success).toBe(false);
  });

  it("rejects competingSources with email (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      competingSources: ["Другая клиника", "user@example.com"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects competingSources with phone (PII)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      competingSources: ["+7 999 111 22 33"],
    });
    expect(result.success).toBe(false);
  });

  it("accepts query without PII", () => {
    const result = geoCheckInputSchema.safeParse({
      ...validInput,
      query: "невролог москва отзывы",
    });
    expect(result.success).toBe(true);
  });
});

describe("GeoCheckInput type — no PII fields", () => {
  it("does not contain name, email, phone, passport, snils, inn fields", () => {
    const piiFields = ["name", "email", "phone", "passport", "snils", "inn", "address", "birthDate"];
    for (const field of piiFields) {
      expect(geoCheckInputSchema.shape).not.toHaveProperty(field);
    }
  });
});

// ---------------------------------------------------------------------------
// safeParseRedisJson
// ---------------------------------------------------------------------------
describe("safeParseRedisJson", () => {
  it("returns null for undefined input", () => {
    expect(safeParseRedisJson<unknown>(undefined)).toBeNull();
  });

  it("parses valid JSON string", () => {
    const result = safeParseRedisJson<{ checks: number }>('{"checks": 5}');
    expect(result).toEqual({ checks: 5 });
  });

  it("returns object as-is (pre-parsed by @upstash/redis)", () => {
    const obj = { checks: 3, queries: 2 };
    const result = safeParseRedisJson<{ checks: number; queries: number }>(obj);
    expect(result).toBe(obj);
  });

  it("returns null for malformed JSON string", () => {
    const result = safeParseRedisJson<unknown>("{invalid}");
    expect(result).toBeNull();
  });

  it("returns null for non-JSON string like number", () => {
    const result = safeParseRedisJson<unknown>("just a string");
    expect(result).toBeNull();
  });

  it("handles array objects pre-parsed", () => {
    const arr = [{ id: "1" }, { id: "2" }];
    const result = safeParseRedisJson<Array<{ id: string }>>(arr);
    expect(result).toBe(arr);
  });

  it("returns null for number input", () => {
    const result = safeParseRedisJson<unknown>(42);
    expect(result).toBeNull();
  });

  it("returns null for boolean input", () => {
    const result = safeParseRedisJson<unknown>(true);
    expect(result).toBeNull();
  });

  it("returns null for empty string (fails JSON.parse)", () => {
    const result = safeParseRedisJson<unknown>("");
    expect(result).toBeNull();
  });

  it("parses a JSON object from already-deserialized object", () => {
    const obj = { a: 1, b: "hello" };
    const result = safeParseRedisJson<Record<string, unknown>>(obj);
    expect(result).toBe(obj);
  });
});

// ---------------------------------------------------------------------------
// sourceUrls PII/credentials validation
// ---------------------------------------------------------------------------
describe("sourceUrls PII and credentials rejection", () => {
  const baseInput = {
    provider: "chatgpt" as const,
    query: "test query",
    checkedAt: "2026-12-13T10:00:00.000Z",
    siteMentioned: false,
    doctorMentioned: false,
    siteLinked: false,
    competingSources: [],
    accuracy: "not-mentioned" as const,
  };

  it("rejects sourceUrl with userinfo (username:password)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://user:pass@example.com/page"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with userinfo (username only)", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://ivan@example.com/page"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with email in query", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/path?email=test@example.com"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with phone number", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/+7-999-123-45-67"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with token query parameter", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/api?token=abc123"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with api_key query parameter", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/data?api_key=sk-xxx"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with secret query parameter", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/data?secret=xxx"],
    });
    expect(result.success).toBe(false);
  });

  it("rejects sourceUrl with password query parameter", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/admin?password=123"],
    });
    expect(result.success).toBe(false);
  });

  it("accepts clean HTTPS source URL", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/article"],
    });
    expect(result.success).toBe(true);
  });

  it("accepts complex but clean URL with path and query", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: ["https://example.com/route?page=1&sort=desc&q=невролог"],
    });
    expect(result.success).toBe(true);
  });

  it("accepts multiple clean URLs", () => {
    const result = geoCheckInputSchema.safeParse({
      ...baseInput,
      sourceUrls: [
        "https://doctor.ru/nevrolog",
        "https://clinic.org/reviews",
      ],
    });
    expect(result.success).toBe(true);
  });
});
