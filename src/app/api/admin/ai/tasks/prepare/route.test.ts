import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  isAdminAuthorized: vi.fn(),
  getAgentTask: vi.fn(),
  transitionAgentTask: vi.fn(),
  isGitHubCodeIntegrationConfigured: vi.fn(),
  readTechnicalTargetFile: vi.fn(),
  createTechnicalDraftPullRequest: vi.fn(),
  getTechnicalPullRequestChecks: vi.fn(),
  generateTechnicalFileRevision: vi.fn(),
}));

vi.mock("@/lib/admin-auth", () => ({ isAdminAuthorized: mocks.isAdminAuthorized }));
vi.mock("@/lib/ai-agent/storage", () => ({ getAgentTask: mocks.getAgentTask, transitionAgentTask: mocks.transitionAgentTask }));
vi.mock("@/lib/ai-agent/github-pr", () => ({
  isGitHubCodeIntegrationConfigured: mocks.isGitHubCodeIntegrationConfigured,
  readTechnicalTargetFile: mocks.readTechnicalTargetFile,
  createTechnicalDraftPullRequest: mocks.createTechnicalDraftPullRequest,
  getTechnicalPullRequestChecks: mocks.getTechnicalPullRequestChecks,
}));
vi.mock("@/lib/ai-providers", () => ({ generateTechnicalFileRevision: mocks.generateTechnicalFileRevision }));
vi.mock("@/lib/ai-providers/medical-filter", () => ({ checkMedicalContent: vi.fn(() => ({ blocked: false })) }));

import { GET, POST } from "./route";

const request = (taskId = "agent-task-123e4567-e89b-12d3-a456-426614174000") => new NextRequest("https://preview.example.com/api/admin/ai/tasks/prepare", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ taskId }),
});

const approvedTask = {
  id: "agent-task-123e4567-e89b-12d3-a456-426614174000",
  title: "Улучшить SEO-метаданные",
  description: "Исправить техническую SEO-проблему.",
  rationale: "Есть подтверждённая находка аудита.",
  risk: "internal",
  status: "approved",
  createdAt: "2026-12-22T10:00:00.000Z",
  updatedAt: "2026-12-22T10:00:00.000Z",
  createdBy: "ai",
  attempts: 0,
  approval: { requestedAt: "2026-12-22T10:00:00.000Z", approvedAt: "2026-12-22T11:00:00.000Z", approvedBy: "admin" },
  proposal: { category: "technical_seo", targetPath: "src/lib/marketing/seo.ts", changeSummary: "Улучшить проверку.", expectedImpact: "Гипотеза.", evidence: ["SEO audit"] },
};

describe("approved technical proposal PR endpoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAdminAuthorized.mockReturnValue(true);
    mocks.getAgentTask.mockResolvedValue(approvedTask);
    mocks.isGitHubCodeIntegrationConfigured.mockReturnValue(true);
    mocks.transitionAgentTask.mockImplementation(async (input: { to: string; taskId: string }) => ({ ...approvedTask, status: input.to, attempts: input.to === "running" ? 1 : 1 }));
    mocks.readTechnicalTargetFile.mockResolvedValue({ sha: "file-sha", content: "export const seo = true;\\n" });
    mocks.generateTechnicalFileRevision.mockResolvedValue({ content: JSON.stringify({ fileContent: "export const seo = false;\\n" }) });
    mocks.createTechnicalDraftPullRequest.mockResolvedValue({ number: 42, url: "https://github.com/example/repo/pull/42", branch: "ai-agent/task", commitSha: "commit-sha", baseBranch: "main" });
    mocks.getTechnicalPullRequestChecks.mockResolvedValue({ state: "success", total: 3, completed: 3, pending: 0, failed: 0, checks: [] });
  });

  it("requires admin authentication", async () => {
    mocks.isAdminAuthorized.mockReturnValue(false);
    const response = await POST(request());
    expect(response.status).toBe(401);
    expect(mocks.getAgentTask).not.toHaveBeenCalled();
  });

  it("fails closed when the GitHub integration is not configured", async () => {
    mocks.isGitHubCodeIntegrationConfigured.mockReturnValue(false);
    const response = await POST(request());
    expect(response.status).toBe(503);
    expect(mocks.getAgentTask).not.toHaveBeenCalled();
  });

  it("rejects a proposal that has not been explicitly approved", async () => {
    mocks.getAgentTask.mockResolvedValue({ ...approvedTask, approval: { requestedAt: approvedTask.createdAt } });
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(mocks.transitionAgentTask).not.toHaveBeenCalled();
  });

  it("rejects a target path outside the technical allowlist", async () => {
    mocks.getAgentTask.mockResolvedValue({
      ...approvedTask,
      proposal: { ...approvedTask.proposal, targetPath: "src/app/api/booking/route.ts" },
    });
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(mocks.transitionAgentTask).not.toHaveBeenCalled();
  });

  it("creates a draft PR only after approval and completes the task", async () => {
    const response = await POST(request());
    const body = await response.json();
    expect(response.status).toBe(201);
    expect(body.pullRequest.url).toBe("https://github.com/example/repo/pull/42");
    expect(body.productionChanged).toBe(false);
    expect(body.merged).toBe(false);
    expect(mocks.transitionAgentTask.mock.calls.map(call => call[0].to).filter(Boolean)).toEqual(["running", "completed"]);
    expect(mocks.createTechnicalDraftPullRequest).toHaveBeenCalledTimes(1);
  });

  it("returns GitHub Actions checks for a completed technical PR task", async () => {
    mocks.getAgentTask.mockResolvedValue({
      ...approvedTask,
      status: "completed",
      resultSummary: "Draft PR #42: https://github.com/example/repo/pull/42 · ветка ai-agent/task",
    });
    const response = await GET(new NextRequest("https://preview.example.com/api/admin/ai/tasks/prepare?taskId=" + approvedTask.id));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.pullRequestNumber).toBe(42);
    expect(body.checks.state).toBe("success");
    expect(mocks.getTechnicalPullRequestChecks).toHaveBeenCalledWith(42, approvedTask.id);
  });

  it("does not look up CI for a task without a created PR", async () => {
    const response = await GET(new NextRequest("https://preview.example.com/api/admin/ai/tasks/prepare?taskId=" + approvedTask.id));
    expect(response.status).toBe(409);
    expect(mocks.getTechnicalPullRequestChecks).not.toHaveBeenCalled();
  });

  it("marks the task failed when code generation fails", async () => {
    mocks.generateTechnicalFileRevision.mockResolvedValue({ content: "", error: "provider unavailable" });
    const response = await POST(request());
    expect(response.status).toBe(422);
    expect(mocks.transitionAgentTask.mock.calls.map(call => call[0].to).filter(Boolean)).toEqual(["running", "failed"]);
    expect(mocks.createTechnicalDraftPullRequest).not.toHaveBeenCalled();
  });
});