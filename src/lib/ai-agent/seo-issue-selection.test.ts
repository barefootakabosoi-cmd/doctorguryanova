import { describe, expect, it } from "vitest";
import { MAX_SEO_ISSUE_TASKS_PER_RUN, selectCriticalSeoIssues } from "./seo-issue-selection";

describe("SEO issue task selection", () => {
  it("selects only critical and high findings with complete bounded fields", () => {
    const result = selectCriticalSeoIssues({ issues: [
      { id: "critical-1", title: "HTTP 500", url: "https://doctorguryanova.ru/a", description: "Server error", recommendation: "Check server", severity: "critical" },
      { id: "high-1", title: "Noindex", url: "https://doctorguryanova.ru/b", description: "Page excluded", recommendation: "Review robots", severity: "high" },
      { id: "medium-1", title: "Canonical", url: "/c", description: "Missing", recommendation: "Add canonical", severity: "medium" },
      { id: "broken", title: "Missing fields", severity: "critical" },
    ] });
    expect(result.map(item => item.id)).toEqual(["critical-1", "high-1"]);
  });

  it("limits a cycle to ten tasks and bounds copied text", () => {
    const issues = Array.from({ length: 14 }, (_, index) => ({
      id: "issue-" + index,
      title: "T".repeat(200),
      url: "U".repeat(600),
      description: "D".repeat(1300),
      recommendation: "R".repeat(900),
      severity: "high",
    }));
    const result = selectCriticalSeoIssues({ issues });
    expect(result).toHaveLength(MAX_SEO_ISSUE_TASKS_PER_RUN);
    expect(result[0].title).toHaveLength(140);
    expect(result[0].url).toHaveLength(500);
    expect(result[0].description).toHaveLength(1200);
    expect(result[0].recommendation).toHaveLength(800);
  });

  it("fails closed for malformed input", () => {
    expect(selectCriticalSeoIssues(null)).toEqual([]);
    expect(selectCriticalSeoIssues({ issues: "not-an-array" })).toEqual([]);
  });
});
