import { describe, expect, it } from "vitest";
import { isAllowedTechnicalTargetPath, parseGeneratedFileContent, validateSourceFileContent } from "./code-revision";

describe("AI code revision safety", () => {
  it("allows only category-specific technical source paths", () => {
    expect(isAllowedTechnicalTargetPath("technical_seo", "src/lib/marketing/seo.ts")).toBe(true);
    expect(isAllowedTechnicalTargetPath("analytics", "src/lib/marketing/conversions.ts")).toBe(true);
    expect(isAllowedTechnicalTargetPath("technical_seo", "src/app/robots.ts")).toBe(true);
    expect(isAllowedTechnicalTargetPath("technical_seo", "src/lib/marketing/conversions.ts")).toBe(false);
    expect(isAllowedTechnicalTargetPath("analytics", "src/lib/marketing/seo.ts")).toBe(false);
    expect(isAllowedTechnicalTargetPath("accessibility", "src/components/button.tsx")).toBe(true);
    expect(isAllowedTechnicalTargetPath("performance", "src/components/card.tsx")).toBe(true);
  });
  it("rejects paths outside the allowlist and sensitive areas", () => {
    for (const path of ["../../package.json", "src/app/api/booking/route.ts", "src/app/admin/page.tsx", "src/lib/medical/content.ts", "src/lib/payment-webhook.ts", "src/app/page.tsx", "src/lib/marketing/integrations.ts", "src/lib/marketing/content.ts", "src/lib/marketing/../admin.ts"]) {
      expect(isAllowedTechnicalTargetPath("technical_seo", path)).toBe(false);
    }
    expect(isAllowedTechnicalTargetPath("accessibility", "src/lib/marketing/seo.ts")).toBe(false);
    expect(isAllowedTechnicalTargetPath("analytics", "src/components/chart.tsx")).toBe(false);
  });
  it("parses only a bounded JSON file payload", () => {
    expect(parseGeneratedFileContent(JSON.stringify({ fileContent: "export const ok = true;" }))).toBe("export const ok = true;");
    expect(() => parseGeneratedFileContent("```json{}")).toThrow();
    expect(() => parseGeneratedFileContent(JSON.stringify({ fileContent: "" }))).toThrow();
    expect(() => parseGeneratedFileContent(JSON.stringify({ fileContent: "x".repeat(50_001) }))).toThrow();
  });
  it("rejects empty, oversized and binary source files", () => {
    expect(() => validateSourceFileContent("")).toThrow();
    expect(() => validateSourceFileContent("x".repeat(50_001))).toThrow();
    expect(() => validateSourceFileContent("abc" + String.fromCharCode(0) + "def")).toThrow();
  });
});