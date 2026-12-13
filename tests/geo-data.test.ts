import { describe, it, expect } from "vitest";
import { geoCheckInputSchema, type GeoCheckInput } from "../src/lib/geo/geo-data";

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
