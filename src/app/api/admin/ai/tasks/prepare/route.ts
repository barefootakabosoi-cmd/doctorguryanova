import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { getAgentTask, transitionAgentTask } from "@/lib/ai-agent/storage";
import { MAX_AGENT_TASK_ATTEMPTS, type AgentTask } from "@/lib/ai-agent/types";
import { isAllowedTechnicalTargetPath, parseGeneratedFileContent } from "@/lib/ai-agent/code-revision";
import { createTechnicalDraftPullRequest, getTechnicalPullRequestChecks, isGitHubCodeIntegrationConfigured, readTechnicalTargetFile, type TechnicalPullRequestResult } from "@/lib/ai-agent/github-pr";
import { generateTechnicalFileRevision } from "@/lib/ai-providers";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const requestSchema = z.object({ taskId: z.string().regex(/^agent-task-[a-f0-9-]{36}$/i) }).strict();

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const taskId = new URL(req.url).searchParams.get("taskId") || "";
  if (!/^agent-task-[a-f0-9-]{36}$/i.test(taskId)) return NextResponse.json({ error: "Invalid task ID" }, { status: 400 });
  if (!isGitHubCodeIntegrationConfigured()) return NextResponse.json({ error: "GitHub-интеграция для технических PR не настроена." }, { status: 503 });
  const task = await getAgentTask(taskId);
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  if (task.status !== "completed" || task.risk !== "internal" || !task.proposal || !task.approval?.approvedAt || !task.resultSummary) {
    return NextResponse.json({ error: "У задачи нет созданного технического Draft PR." }, { status: 409 });
  }
  const match = task.resultSummary.match(/Draft PR #(\d+)/);
  const pullRequestNumber = match ? Number(match[1]) : 0;
  if (!Number.isInteger(pullRequestNumber) || pullRequestNumber < 1) {
    return NextResponse.json({ error: "Не удалось определить номер Draft PR из результата задачи." }, { status: 409 });
  }
  try {
    const checks = await getTechnicalPullRequestChecks(pullRequestNumber, task.id);
    return NextResponse.json({ taskId, pullRequestNumber, checks, checkedAt: new Date().toISOString() });
  } catch {
    return NextResponse.json({ error: "Не удалось получить состояние CI из GitHub." }, { status: 502 });
  }
}

export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid task request" }, { status: 400 });
  if (!isGitHubCodeIntegrationConfigured()) {
    return NextResponse.json({ error: "GitHub-интеграция для технических PR не настроена. Требуются AI_AGENT_GITHUB_TOKEN, AI_AGENT_GITHUB_REPOSITORY и AI_AGENT_GITHUB_BASE_BRANCH." }, { status: 503 });
  }

  const task = await getAgentTask(parsed.data.taskId);
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  if (task.risk !== "internal" || !task.proposal || !task.approval?.approvedAt) {
    return NextResponse.json({ error: "Требуется отдельно согласованное техническое предложение." }, { status: 403 });
  }
  if (task.status !== "approved" && task.status !== "failed") {
    return NextResponse.json({ error: "Задача должна иметь статус «Согласована» или «Ошибка» для безопасного повтора." }, { status: 409 });
  }
  if ((task.attempts || 0) >= MAX_AGENT_TASK_ATTEMPTS) return NextResponse.json({ error: `Исчерпан лимит в ${MAX_AGENT_TASK_ATTEMPTS} попытки подготовки PR.` }, { status: 409 });
  if (!isAllowedTechnicalTargetPath(task.proposal.category, task.proposal.targetPath)) {
    return NextResponse.json({ error: "Целевой файл не входит в разрешённую область технических изменений." }, { status: 403 });
  }

  let runningTask: AgentTask;
  try {
    runningTask = await transitionAgentTask({
      taskId: task.id,
      to: "running",
      actor: "system",
      summary: "Подготовка одного технического файла в отдельной ветке GitHub; production не изменяется.",
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Не удалось запустить подготовку PR." }, { status: 409 });
  }

  let pullRequest: TechnicalPullRequestResult;
  try {
    const source = await readTechnicalTargetFile(task.proposal.targetPath, task.proposal.category);
    const generated = await generateTechnicalFileRevision({
      proposal: task.proposal,
      taskDescription: task.description,
      rationale: task.rationale,
      sourceContent: source.content,
    });
    if (generated.error) throw new Error(generated.error);
    const fileContent = parseGeneratedFileContent(generated.content);
    if (fileContent === source.content) throw new Error("ИИ не предложил изменений: исходный файл возвращён без изменений.");
    if (checkMedicalContent(fileContent).blocked) throw new Error("Подготовленный файл заблокирован фильтром медицинских персональных данных.");
    pullRequest = await createTechnicalDraftPullRequest({ task: runningTask, fileSha: source.sha, fileContent });
  } catch (error) {
    await transitionAgentTask({
      taskId: task.id,
      to: "failed",
      actor: "system",
      summary: "TECHNICAL_PR_PREPARATION_FAILED",
    }).catch(() => null);
    const message = error instanceof Error ? error.message : "Не удалось подготовить Draft PR.";
    return NextResponse.json({ error: message.slice(0, 400), taskId: task.id }, { status: 422 });
  }

  const summary = `Draft PR #${pullRequest.number}: ${pullRequest.url} · ветка ${pullRequest.branch}`;
  try {
    const completed = await transitionAgentTask({
      taskId: task.id,
      to: "completed",
      actor: "system",
      summary,
    });
    return NextResponse.json({ ok: true, task: completed, pullRequest, productionChanged: false, merged: false }, { status: 201 });
  } catch {
    return NextResponse.json({
      ok: true,
      taskId: task.id,
      pullRequest,
      productionChanged: false,
      merged: false,
      warning: "Draft PR создан, но не удалось записать завершение задачи в Redis. Обновите журнал задач; ссылка на PR сохранена в этом ответе.",
    }, { status: 201 });
  }
}