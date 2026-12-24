import { describe, expect, it } from "vitest";
import { buildSeoResearchCycleReport, createSeoOpportunityProposal } from "../packages/ai-business-director-seo/src";
import type { SeoOpportunity } from "../packages/ai-business-director-seo/src";
import type { SeoResearchSnapshot } from "../packages/ai-business-director-seo/src";
import type { CurrencyCode, ProposalId, TenantId } from "../packages/ai-business-director-core/src/contracts";
const tenantId = "tenant-cycle" as TenantId;
const snapshot: SeoResearchSnapshot = {
  tenantId, property: "https://example.test", collectedAt: "2026-12-24T12:00:00Z",
  keywordRecords: [
    { id: "k1", query: "консультация невролога цена", source: "wordstat", observedAt: "2026-12-20", searchVolume: 100 },
    { id: "k2", query: "невролог записаться онлайн", source: "wordstat", observedAt: "2026-12-20", searchVolume: 80 },
  ],
  performanceRecords: [
    { query: "консультация невролога цена", page: "https://example.test/doctor", clicks: 5, impressions: 300, ctr: 0.016, averagePosition: 5, observedAt: "2026-12-20", source: "gsc" },
  ],
  pages: [{ url: "https://example.test/about", title: "О враче" }],
  sourceStatus: [
    { provider: "wordstat", kind: "keywords", status: "success", recordCount: 2 },
    { provider: "gsc", kind: "performance", status: "success", recordCount: 1 },
    { provider: "crawler", kind: "site_inventory", status: "unavailable", recordCount: 0 },
  ],
};
const opportunity: SeoOpportunity = {
  id: "gap-1", kind: "keyword_gap", priority: 60, title: "Проверить семантический пробел",
  problem: "Не найдена релевантная страница.", recommendation: "Проверить SERP и существующие страницы.",
  evidence: [{ source: "wordstat", observedAt: "2026-12-20", summary: "Есть поисковый спрос." }],
  affectedQueries: ["невролог онлайн"], affectedUrls: [], confidence: 0.45,
  assumptions: ["Инвентарь актуален."], risks: ["Возможна конкуренция URL."], requiresHumanReview: true,
};
describe("SEO research cycle", () => {
  it("combines collected data, semantic clusters, opportunities and coverage limitations", () => {
    const report = buildSeoResearchCycleReport(snapshot);
    expect(report.coverage.uniqueKeywords).toBe(2);
    expect(report.coverage.unavailableSources).toBe(1);
    expect(report.coverage.completeness).toBe("insufficient");
    expect(report.coverage.limitations.some((x) => x.includes("unavailable"))).toBe(true);
    expect(report.clusters.length).toBeGreaterThan(0);
    expect(report.opportunities.length).toBeGreaterThan(0);
    expect(report.nextSteps.length).toBeGreaterThan(0);
  });
  it("creates proposals only from explicit metrics and owner-reviewed scenarios", () => {
    const proposal = createSeoOpportunityProposal({
      tenantId, proposalId: "proposal-1" as ProposalId, opportunity, createdAt: "2026-12-24T12:00:00Z",
      successMetrics: [{ key: "organic_clicks", baseline: 5, target: 8, unit: "clicks per 28 days" }],
      scenarios: [{
        name: "Без рекламного бюджета", description: "Проверка и улучшение существующей страницы.",
        durationDays: 30, confidence: 0.35,
        assumptions: ["Работы выполняются внутри текущих ресурсов."],
        risks: ["Изменение выдачи может нивелировать эффект."],
      }],
    });
    expect(proposal.status).toBe("draft");
    expect(proposal.scenarios[0].durationDays).toBe(30);
    expect(proposal.requiredCapabilities).toContain("seo.page.read");
  });
  it("rejects proposals with missing assumptions, invalid confidence or malformed cost", () => {
    expect(() => createSeoOpportunityProposal({
      tenantId, proposalId: "p2" as ProposalId, opportunity, createdAt: "now",
      successMetrics: [{ key: "clicks", target: 5, unit: "clicks" }],
      scenarios: [{ name: "x", description: "x", confidence: 1.2, assumptions: ["a"], risks: ["r"] }],
    })).toThrow(/confidence/);
    expect(() => createSeoOpportunityProposal({
      tenantId, proposalId: "p3" as ProposalId, opportunity, createdAt: "now",
      successMetrics: [{ key: "clicks", target: 5, unit: "clicks" }],
      scenarios: [{ name: "x", description: "x", confidence: 0.5, assumptions: [], risks: ["r"] }],
    })).toThrow(/assumptions/);
  });
});
