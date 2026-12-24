import { describe, expect, it } from "vitest";
import { createSeoBusinessProposal, generateSeoOpportunities, type SeoOpportunity } from "../packages/ai-business-director-seo/src";
import type { ProposalId, TenantId } from "../packages/ai-business-director-core/src/contracts";
const base: SeoOpportunity = {
  id: "gap-1", kind: "keyword_gap", priority: 70, title: "Проверить семантический пробел",
  problem: "Нет подходящей страницы.", recommendation: "Проверить SERP и согласовать страницу.",
  evidence: [{ source: "wordstat", observedAt: "2026-12-24T00:00:00.000Z", summary: "Наблюдалась частотность." }],
  affectedQueries: ["консультация невролога"], affectedUrls: [], confidence: 0.45,
  assumptions: ["Инвентарь страниц актуален."], risks: ["Возможна каннибализация."], requiresHumanReview: true,
};
describe("SEO opportunity engine", () => {
  it("creates explainable low-CTR and keyword-gap opportunities", () => {
    const result = generateSeoOpportunities({
      keywordRecords: [
        { id: "k1", query: "консультация невролога цена", source: "wordstat", observedAt: "2026-12-24", searchVolume: 300 },
        { id: "k2", query: "как выбрать невролога", source: "wordstat", observedAt: "2026-12-24", searchVolume: 100 },
      ],
      performanceRecords: [{ query: "консультация невролога цена", page: "/neurologist", clicks: 4, impressions: 1200, ctr: 4 / 1200, averagePosition: 5.2, observedAt: "2026-12-24T00:00:00.000Z", source: "gsc" }],
      pages: [{ url: "/neurologist", title: "Невролог онлайн", h1: "Запись к неврологу" }],
    });
    expect(result.some((item) => item.kind === "high_impression_low_ctr")).toBe(true);
    expect(result.some((item) => item.kind === "keyword_gap")).toBe(true);
    expect(result.every((item) => item.requiresHumanReview && item.evidence.length && item.risks.length)).toBe(true);
  });
  it("requires explicit metrics and rejects invalid confidence", () => {
    expect(() => createSeoBusinessProposal({ tenantId: "t" as TenantId, proposalId: "p" as ProposalId, opportunity: base, createdAt: "2026-12-24T00:00:00.000Z", successMetrics: [], scenarios: [] })).toThrow(/success metric/);
    expect(() => createSeoBusinessProposal({ tenantId: "t" as TenantId, proposalId: "p" as ProposalId, opportunity: base, createdAt: "2026-12-24T00:00:00.000Z", successMetrics: [{ key: "clicks", target: 10, unit: "clicks" }], scenarios: [{ name: "bad", description: "bad", confidence: 1.2, assumptions: [], risks: [] }] })).toThrow(/confidence/);
  });
  it("creates draft proposals with explicit targets and scenario ranges", () => {
    const proposal = createSeoBusinessProposal({
      tenantId: "t" as TenantId, proposalId: "p" as ProposalId, opportunity: base, createdAt: "2026-12-24T00:00:00.000Z",
      successMetrics: [{ key: "organic_clicks", baseline: 100, target: 120, unit: "clicks/28d" }],
      scenarios: [{ name: "Conservative", description: "Test a reviewed metadata change.", durationDays: 28, confidence: 0.4, assumptions: ["Traffic mix remains comparable."], risks: ["CTR may decrease."] }],
    });
    expect(proposal.status).toBe("draft");
    expect(proposal.successMetrics[0].target).toBe(120);
  });
});
