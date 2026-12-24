import { describe, expect, it } from "vitest";
import { createPageMetadataChangeDraft, validatePageMetadataProposal } from "../packages/ai-business-director-seo/src";
import type { PageMetadataProposal, PageMetadataSnapshot } from "../packages/ai-business-director-seo/src";
const current: PageMetadataSnapshot = {
  url: "/services/neurologist",
  title: "Консультация невролога онлайн",
  description: "Информация об онлайн-консультации невролога.",
};
const proposal: PageMetadataProposal = {
  url: current.url,
  title: "Онлайн-консультация невролога — запись",
  description: "Узнайте о формате консультации невролога, условиях записи и стоимости услуги.",
  rationale: "Сделать сниппет точнее и яснее отразить коммерческий интент.",
  evidence: [{ source: "search_console", observedAt: "2026-12-24T00:00:00Z", summary: "Есть показы по запросам с намерением записаться." }],
  expectedSignals: ["CTR по целевым запросам", "Клики на страницу", "Квалифицированные обращения"],
  risks: ["CTR может снизиться; результат зависит от состава выдачи."],
  requiresDomainExpertApproval: true,
};
describe("SEO page metadata change drafts", () => {
  it("creates a non-publishable diff with explicit approvals", () => {
    const draft = createPageMetadataChangeDraft(current, proposal);
    expect(draft.status).toBe("draft");
    expect(draft.publishable).toBe(false);
    expect(draft.before.title).toBe(current.title);
    expect(draft.after.title).toBe(proposal.title);
    expect(draft.changedFields).toContain("title");
    expect(draft.requiredApprovals).toEqual(["owner", "domain_expert"]);
  });
  it("rejects external URLs, path changes, markup and empty evidence", () => {
    const invalid = { ...proposal, url: "https://evil.example", title: "<script>alert(1)</script>", evidence: [] };
    const result = validatePageMetadataProposal(current, invalid);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(3);
  });
  it("rejects no-op metadata changes", () => {
    const result = validatePageMetadataProposal(current, { ...proposal, title: current.title, description: current.description });
    expect(result.valid).toBe(false);
    expect(result.errors.join(" ")).toMatch(/does not change/);
  });
  it("requires expert review only when the domain pack marks it necessary", () => {
    const draft = createPageMetadataChangeDraft(current, { ...proposal, requiresDomainExpertApproval: false });
    expect(draft.requiredApprovals).toEqual(["owner"]);
  });
});
