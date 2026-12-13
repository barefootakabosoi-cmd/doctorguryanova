import { describe, it, expect } from "vitest";
import { generateGeoRecommendations } from "../src/lib/geo/recommendations";
import type { GeoSummary, GeoCheck, GeoPageAudit } from "../src/lib/marketing/types";

const emptyAudits: GeoPageAudit[] = [];

describe("generateGeoRecommendations", () => {
  it("returns start-checks recommendation when no checks", () => {
    const summary: GeoSummary = {
      checks: 0,
      queries: 0,
      siteMentionRate: null,
      siteLinkRate: null,
      sourcePages: 0,
      lastCheckedAt: null,
    };
    const recs = generateGeoRecommendations(summary, [], emptyAudits);
    expect(recs).toHaveLength(1);
    expect(recs[0].id).toBe("geo-start-checks");
    expect(recs[0].priority).toBe("high");
  });

  it("creates recommendations from actual audit issues", () => {
    const summary: GeoSummary = {
      checks: 5,
      queries: 3,
      siteMentionRate: 0.8,
      siteLinkRate: 0.6,
      sourcePages: 2,
      lastCheckedAt: "2026-12-13T10:00:00.000Z",
    };
    const checks: GeoCheck[] = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`,
      provider: "chatgpt",
      query: `query-${i}`,
      checkedAt: "2026-12-13T10:00:00.000Z",
      siteMentioned: true,
      doctorMentioned: false,
      siteLinked: true,
      sourceUrls: [],
      competingSources: [],
      accuracy: "correct",
      notes: "",
    }));
    const audits: GeoPageAudit[] = [
      {
        url: "/",
        status: "ok",
        hasClearAnswer: true,
        hasAuthor: false,
        hasDates: true,
        hasSources: false,
        hasStructuredData: true,
        issues: ["Отсутствует мета-тег author", "Не найдены ссылки на научные источники (PubMed, DOI и др.)"],
      },
      {
        url: "/nevrologiya",
        status: "ok",
        hasClearAnswer: true,
        hasAuthor: true,
        hasDates: true,
        hasSources: true,
        hasStructuredData: true,
        issues: [],
      },
    ];
    const recs = generateGeoRecommendations(summary, checks, audits);
    // Должны быть рекомендации только по фактическим issues
    const auditRecs = recs.filter((r) => r.id.startsWith("geo-audit-"));
    expect(auditRecs.length).toBe(2); // 2 issues на главной
    expect(auditRecs.every((r) => r.id.includes("home"))).toBe(true);
    expect(auditRecs.some((r) => r.title.includes("author"))).toBe(true);
    expect(auditRecs.some((r) => r.title.includes("PubMed"))).toBe(true);
    // Не должно быть generic рекомендаций "провести аудит"
    expect(recs.some((r) => r.title.includes("Провести GEO-аудит"))).toBe(false);
  });

  it("creates error recommendation for errored audit", () => {
    const summary: GeoSummary = {
      checks: 5,
      queries: 3,
      siteMentionRate: 0.8,
      siteLinkRate: 0.6,
      sourcePages: 2,
      lastCheckedAt: "2026-12-13T10:00:00.000Z",
    };
    const checks: GeoCheck[] = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`,
      provider: "chatgpt",
      query: `query-${i}`,
      checkedAt: "2026-12-13T10:00:00.000Z",
      siteMentioned: true,
      doctorMentioned: false,
      siteLinked: true,
      sourceUrls: [],
      competingSources: [],
      accuracy: "correct",
      notes: "",
    }));
    const audits: GeoPageAudit[] = [
      {
        url: "/blog",
        status: "error",
        hasClearAnswer: null,
        hasAuthor: null,
        hasDates: null,
        hasSources: null,
        hasStructuredData: null,
        issues: ["HTTP 500 Internal Server Error"],
      },
    ];
    const recs = generateGeoRecommendations(summary, checks, audits);
    const errorRec = recs.find((r) => r.id.startsWith("geo-audit-error-"));
    expect(errorRec).toBeDefined();
    expect(errorRec!.priority).toBe("high");
  });

  it("does not create audit recommendations when audits have no issues", () => {
    const summary: GeoSummary = {
      checks: 5,
      queries: 3,
      siteMentionRate: 0.8,
      siteLinkRate: 0.6,
      sourcePages: 2,
      lastCheckedAt: "2026-12-13T10:00:00.000Z",
    };
    const checks: GeoCheck[] = Array.from({ length: 5 }, (_, i) => ({
      id: `c${i}`,
      provider: "chatgpt",
      query: `query-${i}`,
      checkedAt: "2026-12-13T10:00:00.000Z",
      siteMentioned: true,
      doctorMentioned: false,
      siteLinked: true,
      sourceUrls: [],
      competingSources: [],
      accuracy: "correct",
      notes: "",
    }));
    const audits: GeoPageAudit[] = [
      {
        url: "/",
        status: "ok",
        hasClearAnswer: true,
        hasAuthor: true,
        hasDates: true,
        hasSources: true,
        hasStructuredData: true,
        issues: [],
      },
      {
        url: "/nevrologiya",
        status: "ok",
        hasClearAnswer: true,
        hasAuthor: true,
        hasDates: true,
        hasSources: true,
        hasStructuredData: true,
        issues: [],
      },
    ];
    const recs = generateGeoRecommendations(summary, checks, audits);
    const auditRecs = recs.filter((r) => r.id.startsWith("geo-audit-"));
    expect(auditRecs).toHaveLength(0);
  });

  it("all recommendations have required fields", () => {
    const summary: GeoSummary = {
      checks: 10,
      queries: 5,
      siteMentionRate: 0.3,
      siteLinkRate: 0.2,
      sourcePages: 3,
      lastCheckedAt: "2026-12-13T10:00:00.000Z",
    };
    const checks: GeoCheck[] = Array.from({ length: 10 }, (_, i) => ({
      id: `c${i}`,
      provider: "chatgpt",
      query: `query-${i % 3}`,
      checkedAt: "2026-12-13T10:00:00.000Z",
      siteMentioned: i < 3,
      doctorMentioned: false,
      siteLinked: i < 2,
      sourceUrls: [],
      competingSources: [],
      accuracy: "correct",
      notes: "",
    }));
    const audits: GeoPageAudit[] = [
      {
        url: "/",
        status: "ok",
        hasClearAnswer: true,
        hasAuthor: false,
        hasDates: true,
        hasSources: true,
        hasStructuredData: true,
        issues: ["Отсутствует мета-тег author"],
      },
    ];
    const recs = generateGeoRecommendations(summary, checks, audits);
    for (const rec of recs) {
      expect(rec.id).toBeDefined();
      expect(rec.kind).toBe("geo");
      expect(rec.title).toBeDefined();
      expect(rec.reason).toBeDefined();
      expect(rec.expectedEffect).toBeDefined();
      expect(["high", "medium", "low"]).toContain(rec.priority);
      expect(["new", "in-progress", "done", "dismissed"]).toContain(rec.status);
    }
  });
});
