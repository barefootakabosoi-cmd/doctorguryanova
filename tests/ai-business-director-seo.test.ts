import { describe, expect, it } from "vitest";
import {
  classifySearchIntent,
  clusterKeywords,
  detectCannibalization,
  mapKeywordsToPages,
  normalizeKeywords,
  tokenizeQuery,
  type KeywordRecord,
} from "../packages/ai-business-director-seo/src";

const records: KeywordRecord[] = [
  { id: "1", query: "Консультация невролога цена", source: "wordstat", observedAt: "2026-12-24", searchVolume: 120 },
  { id: "2", query: "консультация невролога цена", source: "webmaster", observedAt: "2026-12-24", searchVolume: 100 },
  { id: "3", query: "как выбрать невролога", source: "gsc", observedAt: "2026-12-24", searchVolume: 70 },
  { id: "4", query: "симптомы мигрени", source: "wordstat", observedAt: "2026-12-24", searchVolume: 300 },
];

describe("SEO semantic engine", () => {
  it("normalizes spelling, punctuation and duplicate provider rows without double-counting", () => {
    const normalized = normalizeKeywords(records);
    expect(normalized).toHaveLength(3);
    const duplicate = normalized.find((item) => item.normalizedQuery === "консультация невролога цена");
    expect(duplicate?.searchVolume).toBe(120);
    expect(duplicate?.source).toContain("wordstat");
    expect(duplicate?.source).toContain("webmaster");
  });

  it("classifies search intent with explicit mixed/unknown states", () => {
    expect(classifySearchIntent("записаться к неврологу")).toBe("transactional");
    expect(classifySearchIntent("симптомы мигрени")).toBe("informational");
    expect(classifySearchIntent("лучший врач невролог")).toBe("commercial");
    expect(classifySearchIntent("официальный сайт клиники")).toBe("mixed");
    expect(classifySearchIntent("невролог Москва")).toBe("unknown");
  });

  it("tokenizes Russian text deterministically", () => {
    expect(tokenizeQuery("Консультация невролога в Москве!")).toEqual(["консультация", "невролога", "москве"]);
  });

  it("clusters similar intent-compatible keywords and preserves volume evidence", () => {
    const clusters = clusterKeywords(normalizeKeywords(records), 0.2);
    expect(clusters.length).toBeGreaterThan(0);
    expect(clusters.reduce((sum, cluster) => sum + cluster.totalSearchVolume, 0)).toBe(490);
    expect(clusters.every((cluster) => cluster.evidenceSources.length > 0)).toBe(true);
  });

  it("maps keywords to the most relevant existing page or recommends a gap", () => {
    const keywords = normalizeKeywords(records);
    const matches = mapKeywordsToPages(keywords, [
      { url: "/neurologist", title: "Консультация невролога", h1: "Запись к неврологу" },
      { url: "/migraine", title: "Мигрень: симптомы и причины", h1: "Симптомы мигрени" },
    ]);
    expect(matches.find((item) => item.query.includes("мигрени"))?.url).toBe("/migraine");
    expect(matches.some((item) => item.recommendation === "create_page")).toBe(true);
  });

  it("flags possible cannibalization but does not claim it as a certainty", () => {
    const keywords = normalizeKeywords([
      { id: "k1", query: "консультация невролога", source: "test", observedAt: "2026-12-24" },
    ]);
    const findings = detectCannibalization(keywords, [
      { url: "/neurologist", title: "Консультация невролога", h1: "Невролог онлайн" },
      { url: "/consult", title: "Консультация невролога онлайн", h1: "Запись к неврологу" },
    ]);
    expect(findings).toHaveLength(1);
    expect(findings[0].competingUrls).toHaveLength(2);
  });

  it("rejects invalid clustering thresholds", () => {
    expect(() => clusterKeywords([], 2)).toThrow(/between 0 and 1/);
  });
});
