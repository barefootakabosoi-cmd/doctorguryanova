import type { AgentTask } from "./types";
import { isAllowedTechnicalTargetPath, validateSourceFileContent } from "./code-revision";

interface GitHubFileResponse { sha: string; content: string; encoding: string; size: number }
interface GitHubRefResponse { object: { sha: string } }
interface GitHubPullResponse { number: number; html_url: string; draft: boolean; body?: string | null; head?: { ref?: string } }

export interface TechnicalPullRequestResult {
  number: number;
  url: string;
  branch: string;
  commitSha: string;
  baseBranch: string;
}

export function isGitHubCodeIntegrationConfigured(): boolean {
  return Boolean(
    process.env.AI_AGENT_GITHUB_TOKEN?.trim() &&
    process.env.AI_AGENT_GITHUB_REPOSITORY?.trim() &&
    process.env.AI_AGENT_GITHUB_BASE_BRANCH?.trim()
  );
}

function getConfig() {
  const token = process.env.AI_AGENT_GITHUB_TOKEN?.trim();
  const repository = process.env.AI_AGENT_GITHUB_REPOSITORY?.trim();
  const baseBranch = process.env.AI_AGENT_GITHUB_BASE_BRANCH?.trim();
  if (!token || !repository || !baseBranch) throw new Error("Интеграция GitHub для технических PR не настроена.");
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository)) throw new Error("Некорректная настройка репозитория GitHub.");
  if (!/^[a-zA-Z0-9._/-]{1,100}$/.test(baseBranch) || baseBranch.includes("..")) throw new Error("Некорректная базовая ветка GitHub.");
  return { token, repository, baseBranch };
}

async function githubRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { token } = getConfig();
  const response = await fetch("https://api.github.com" + path, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: "Bearer " + token,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!response.ok) {
    const message = data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string"
      ? (data as { message: string }).message.slice(0, 180)
      : "GitHub API request failed";
    throw new Error("GitHub API " + response.status + ": " + message);
  }
  return data as T;
}

function encodeContentPath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export async function readTechnicalTargetFile(targetPath: string, category: NonNullable<AgentTask["proposal"]>["category"]): Promise<{ sha: string; content: string }> {
  if (!isAllowedTechnicalTargetPath(category, targetPath)) throw new Error("Целевой файл не входит в разрешённую область технических изменений.");
  const { repository, baseBranch } = getConfig();
  const file = await githubRequest<GitHubFileResponse>(`/repos/${repository}/contents/${encodeContentPath(targetPath)}?ref=${encodeURIComponent(baseBranch)}`);
  if (!file || file.encoding !== "base64" || typeof file.content !== "string" || typeof file.sha !== "string") throw new Error("GitHub не вернул текстовую версию целевого файла.");
  const content = Buffer.from(file.content.replace(/\s/g, ""), "base64").toString("utf8");
  validateSourceFileContent(content);
  return { sha: file.sha, content };
}

export interface TechnicalPullRequestChecks {
  state: "pending" | "success" | "failure" | "no_checks";
  total: number;
  completed: number;
  pending: number;
  failed: number;
  checks: Array<{ name: string; status: string; conclusion: string | null; url: string | null }>;
}

export async function getTechnicalPullRequestChecks(pullRequestNumber: number, taskId: string): Promise<TechnicalPullRequestChecks> {
  if (!Number.isInteger(pullRequestNumber) || pullRequestNumber < 1) throw new Error("Некорректный номер Pull Request.");
  const { repository } = getConfig();
  const pull = await githubRequest<{ draft?: boolean; body?: string | null; head?: { sha?: string } }>(`/repos/${repository}/pulls/${pullRequestNumber}`);
  const headSha = pull?.head?.sha;
  if (pull?.draft !== true || !pull.body?.includes("AI_AGENT_TASK_ID: " + taskId)) {
    throw new Error("Проверять можно только Draft PR, созданный для этой задачи директором.");
  }
  if (!headSha || !/^[a-f0-9]{40}$/i.test(headSha)) throw new Error("GitHub не вернул commit SHA для Pull Request.");
  const response = await githubRequest<{ total_count?: number; check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null; html_url?: string }> }>(
    `/repos/${repository}/commits/${headSha}/check-runs?per_page=100`,
  );
  const checkRuns = Array.isArray(response?.check_runs) ? response.check_runs : [];
  const checks = checkRuns.slice(0, 30).map((item) => ({
    name: typeof item.name === "string" ? item.name.slice(0, 120) : "Unnamed check",
    status: typeof item.status === "string" ? item.status : "unknown",
    conclusion: typeof item.conclusion === "string" ? item.conclusion : null,
    url: typeof item.html_url === "string" ? item.html_url : null,
  }));
  const total = Number.isFinite(response?.total_count) ? Number(response.total_count) : checks.length;
  const completed = checkRuns.filter((item) => item.status === "completed").length;
  const pending = Math.max(0, total - completed);
  const failed = checkRuns.filter((item) => item.status === "completed" && item.conclusion !== "success" && item.conclusion !== "skipped" && item.conclusion !== "neutral").length;
  const state: TechnicalPullRequestChecks["state"] = total === 0
    ? "no_checks"
    : failed > 0
      ? "failure"
      : pending > 0
        ? "pending"
        : "success";
  return { state, total, completed, pending, failed, checks };
}

export async function createTechnicalDraftPullRequest(input: { task: AgentTask; fileSha: string; fileContent: string }): Promise<TechnicalPullRequestResult> {
  const { task } = input;
  if (!task.proposal || task.risk !== "internal" || !task.approval?.approvedAt) throw new Error("Для создания PR требуется согласованное техническое предложение.");
  if (!isAllowedTechnicalTargetPath(task.proposal.category, task.proposal.targetPath)) throw new Error("Целевой файл не входит в разрешённую область технических изменений.");
  validateSourceFileContent(input.fileContent);
  const { repository, baseBranch } = getConfig();
  const branchName = "ai-agent/" + task.id + "-attempt-" + Math.max(1, task.attempts || 1);
  const existingPulls = await githubRequest<GitHubPullResponse[]>(`/repos/${repository}/pulls?state=open&per_page=100`);
  const existing = existingPulls.find((item) => item?.body?.includes("AI_AGENT_TASK_ID: " + task.id));
  if (existing) {
    if (!existing.draft || typeof existing.html_url !== "string") {
      throw new Error("Для этой задачи уже существует PR, который не является ожидаемым Draft PR.");
    }
    return { number: existing.number, url: existing.html_url, branch: existing.head?.ref || branchName, commitSha: "", baseBranch };
  }

  const baseRef = await githubRequest<GitHubRefResponse>(`/repos/${repository}/git/ref/heads/${encodeURIComponent(baseBranch)}`);
  await githubRequest(`/repos/${repository}/git/refs`, { method: "POST", body: JSON.stringify({ ref: "refs/heads/" + branchName, sha: baseRef.object.sha }) });

  try {
    const committed = await githubRequest<{ commit: { sha: string } }>(`/repos/${repository}/contents/${encodeContentPath(task.proposal.targetPath)}`, {
      method: "PUT",
      body: JSON.stringify({
        message: "ai: prepare approved technical proposal " + task.id,
        content: Buffer.from(input.fileContent, "utf8").toString("base64"),
        branch: branchName,
        sha: input.fileSha,
      }),
    });
    const body = [
      "## AI Marketing Director — техническое предложение",
      "",
      task.proposal.changeSummary,
      "",
      "**Ожидаемый эффект (гипотеза):** " + task.proposal.expectedImpact,
      "",
      "**Основания:**",
      ...task.proposal.evidence.map((item) => "- " + item),
      "",
      "**Ограничения:** изменён только один разрешённый файл; это Draft PR. Production не изменяется. Перед слиянием обязательны CI и ручная проверка diff.",
      "",
      "AI_AGENT_TASK_ID: " + task.id,
    ].join("\n");
    const pull = await githubRequest<GitHubPullResponse>(`/repos/${repository}/pulls`, {
      method: "POST",
      body: JSON.stringify({ title: "[AI draft] " + task.title.slice(0, 180), head: branchName, base: baseBranch, body, draft: true }),
    });
    if (!pull || typeof pull.html_url !== "string" || !Number.isInteger(pull.number) || pull.draft !== true) throw new Error("GitHub не подтвердил создание Draft Pull Request.");
    return { number: pull.number, url: pull.html_url, branch: branchName, commitSha: committed.commit.sha, baseBranch };
  } catch (error) {
    await githubRequest(`/repos/${repository}/git/refs/heads/${encodeURIComponent(branchName)}`, { method: "DELETE" }).catch(() => null);
    throw error;
  }
}