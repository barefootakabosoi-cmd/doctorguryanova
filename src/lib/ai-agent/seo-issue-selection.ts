export interface SeoIssueTaskCandidate {
  id: string;
  title: string;
  url: string;
  description: string;
  recommendation: string;
  severity: "critical" | "high";
}

export const MAX_SEO_ISSUE_TASKS_PER_RUN = 10;

/** Select only bounded, actionable high-priority SEO findings from untrusted tool output. */
export function selectCriticalSeoIssues(result: unknown): SeoIssueTaskCandidate[] {
  if (!result || typeof result !== "object" || !Array.isArray((result as { issues?: unknown }).issues)) return [];
  return ((result as { issues: unknown[] }).issues).flatMap((raw) => {
    if (!raw || typeof raw !== "object") return [];
    const issue = raw as Record<string, unknown>;
    if (
      typeof issue.id !== "string" || !issue.id || issue.id.length > 200 ||
      typeof issue.title !== "string" || typeof issue.url !== "string" ||
      typeof issue.description !== "string" || typeof issue.recommendation !== "string" ||
      (issue.severity !== "critical" && issue.severity !== "high")
    ) return [];
    return [{
      id: issue.id,
      title: issue.title.slice(0, 140),
      url: issue.url.slice(0, 500),
      description: issue.description.slice(0, 1200),
      recommendation: issue.recommendation.slice(0, 800),
      severity: issue.severity as "critical" | "high",
    }];
  }).slice(0, MAX_SEO_ISSUE_TASKS_PER_RUN);
}
