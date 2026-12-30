import { describe, expect, it } from "vitest";
import { ModelProviderError } from "../packages/ai-business-director-model-gateway/src/gateway";
import { parseGigaChatJsonOutput } from "../packages/ai-business-director-model-gateway/src/gigachat-provider";

describe("parseGigaChatJsonOutput", () => {
  it("parses a plain JSON object", () => {
    expect(parseGigaChatJsonOutput('{"ok":true}')).toEqual({ ok: true });
  });

  it("parses a fenced JSON object", () => {
    expect(parseGigaChatJsonOutput('```json\n{"ok":true}\n```')).toEqual({ ok: true });
  });

  it("extracts a JSON object surrounded by short prose", () => {
    expect(parseGigaChatJsonOutput('Результат: {"ok":true} Готово.')).toEqual({ ok: true });
  });

  it("rejects content without a JSON object using a safe provider error by default", () => {
    expect(() => parseGigaChatJsonOutput("не могу сформировать ответ")).toThrow(ModelProviderError);
  });

  it("accepts plain text only when conversational fallback is explicitly enabled", () => {
    expect(parseGigaChatJsonOutput("Ответ директора обычным текстом.", true)).toBe("Ответ директора обычным текстом.");
    expect(() => parseGigaChatJsonOutput("Ответ директора обычным текстом.")).toThrow(ModelProviderError);
  });
});
