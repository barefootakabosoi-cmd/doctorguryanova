import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTechnicalDraftPullRequest, getTechnicalPullRequestChecks, isGitHubCodeIntegrationConfigured, readTechnicalTargetFile } from "./github-pr";
import type { AgentTask } from "./types";

const task: AgentTask = {
  id: "agent-task-123e4567-e89b-12d3-a456-426614174000",
  title: "Улучшить SEO",
  description: "Проверить технический SEO.",
  rationale: "Подтверждённая проблема.",
  risk: "internal" as const,
  status: "running" as const,
  createdAt: "2026-12-22T10:00:00.000Z",
  updatedAt: "2026-12-22T10:00:00.000Z",
  createdBy: "ai" as const,
  attempts: 1,
  approval: { requestedAt: "2026-12-22T09:00:00.000Z", approvedAt: "2026-12-22T09:30:00.000Z", approvedBy: "admin" },
  proposal: { category: "technical_seo" as const, targetPath: "src/lib/marketing/seo.ts", changeSummary: "Улучшить проверку.", expectedImpact: "Гипотеза.", evidence: ["SEO audit"] },
};

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

describe("GitHub technical draft PR integration", () => {
  beforeEach(() => {
    vi.stubEnv("AI_AGENT_GITHUB_TOKEN", "test-token");
    vi.stubEnv("AI_AGENT_GITHUB_REPOSITORY", "example/repo");
    vi.stubEnv("AI_AGENT_GITHUB_BASE_BRANCH", "main");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("reports missing integration configuration without exposing credentials", () => {
    vi.stubEnv("AI_AGENT_GITHUB_TOKEN", "");
    expect(isGitHubCodeIntegrationConfigured()).toBe(false);
  });

  it("reads only allowlisted text files from the configured base branch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({
      sha: "blob-sha",
      encoding: "base64",
      size: 23,
      content: Buffer.from("export const seo = true;\\n").toString("base64"),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await readTechnicalTargetFile("src/lib/marketing/seo.ts", "technical_seo");
    expect(result.sha).toBe("blob-sha");
    expect(result.content).toBe("export const seo = true;\\n");
    expect(fetchMock.mock.calls[0][0]).toContain("ref=main");
    await expect(readTechnicalTargetFile("src/app/api/booking/route.ts", "technical_seo")).rejects.toThrow();
  });

  it("summarizes GitHub Actions checks without treating pending jobs as success", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ draft: true, body: "AI_AGENT_TASK_ID: " + task.id, head: { sha: "a".repeat(40) } }))
      .mockResolvedValueOnce(jsonResponse({
        total_count: 3,
        check_runs: [
          { name: "lint", status: "completed", conclusion: "success", html_url: "https://github.com/checks/1" },
          { name: "tests", status: "completed", conclusion: "failure", html_url: "https://github.com/checks/2" },
          { name: "build", status: "in_progress", conclusion: null, html_url: "https://github.com/checks/3" },
        ],
      }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await getTechnicalPullRequestChecks(73, task.id);
    expect(result.state).toBe("failure");
    expect(result.total).toBe(3);
    expect(result.completed).toBe(2);
    expect(result.pending).toBe(1);
    expect(result.failed).toBe(1);
    expect(fetchMock.mock.calls[1][0]).toContain("/check-runs?per_page=100");
  });

  it("recovers an existing draft PR from an earlier retry branch", async () => {
    const earlierBranch = "ai-agent/" + task.id + "-attempt-1";
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([{
      number: 72,
      html_url: "https://github.com/example/repo/pull/72",
      draft: true,
      body: "AI_AGENT_TASK_ID: " + task.id,
      head: { ref: earlierBranch },
    }]));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createTechnicalDraftPullRequest({
      task: { ...task, attempts: 2 },
      fileSha: "file-sha",
      fileContent: "export const seo = false;",
    });
    expect(result.number).toBe(72);
    expect(result.branch).toBe(earlierBranch);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("creates a single-file draft PR on an isolated attempt branch", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ object: { sha: "base-sha" } }))
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ commit: { sha: "new-commit" } }))
      .mockResolvedValueOnce(jsonResponse({ number: 73, html_url: "https://github.com/example/repo/pull/73", draft: true }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createTechnicalDraftPullRequest({ task, fileSha: "file-sha", fileContent: "export const seo = false;\\n" });
    expect(result.number).toBe(73);
    expect(result.branch).toBe("ai-agent/" + task.id + "-attempt-1");
    const createPrCall = fetchMock.mock.calls[4];
    expect(createPrCall[0]).toContain("/pulls");
    expect(JSON.parse(String(createPrCall[1]?.body))).toMatchObject({ draft: true, base: "main" });
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({ branch: result.branch, sha: "file-sha" });
  });
});