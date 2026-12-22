/**
 * Executes only registered read-only analytics tools.
 * Every execution is represented by a task and an audit trail.
 * No external, financial, publishing, or website-mutating tool can enter here.
 */
import { isSourceVerificationSuccessful, MAX_AGENT_TASK_ATTEMPTS, type AgentToolName } from "./types";
import { createAgentTask, getAgentTask, transitionAgentTask } from "./storage";
import { executeAgentTool, validateAgentToolInput } from "./tools";

const TOOL_LABELS: Record<AgentToolName, string> = {
  get_marketing_overview: "Обзор маркетинга",
  run_seo_audit: "SEO-аудит",
  get_conversion_summary: "Сводка конверсий",
};

export async function executeReadOnlyAgentTool(name: string, rawInput: unknown): Promise<{
  taskId: string;
  result: unknown;
}> {
  if (!Object.prototype.hasOwnProperty.call(TOOL_LABELS, name)) {
    throw new Error("Исполнитель принимает только разрешённые read-only инструменты.");
  }

  const toolName = name as AgentToolName;
  const input = validateAgentToolInput(toolName, rawInput);
  const period = input.period as "7d" | "30d" | "90d";

  // Persist the task before touching an analytics source. If storage is down,
  // fail closed and do not execute an unlogged operation.
  const task = await createAgentTask({
    title: `${TOOL_LABELS[toolName]} · ${period}`,
    description: `Получить агрегированные данные с помощью инструмента «${TOOL_LABELS[toolName]}».`,
    rationale: "Запрос пользователя в чате ИИ-маркетолога. Read-only операция без изменения сайта или внешних систем.",
    risk: "read_only",
    createdBy: "ai",
    tool: { name: toolName, input: { period } },
  });

  await transitionAgentTask({
    taskId: task.id,
    to: "running",
    actor: "system",
    summary: "Запущен разрешённый read-only инструмент.",
  });

  try {
    const result = await executeAgentTool(toolName, input);
    await transitionAgentTask({
      taskId: task.id,
      to: "completed",
      actor: "system",
      summary: `Инструмент «${TOOL_LABELS[toolName]}» завершён. Результат передан в чат.`,
    });
    return { taskId: task.id, result };
  } catch (error) {
    await transitionAgentTask({
      taskId: task.id,
      to: "failed",
      actor: "system",
      summary: "READ_ONLY_TOOL_FAILED",
    });
    throw error;
  }
}


/**
 * Executes and verifies an existing source-monitoring task.
 * Only tasks carrying an allowlisted read-only tool and an explicit source ID
 * can enter this path. A task is completed only when the source reports
 * "ok" or "empty" on the second request; this verifies request availability, not upstream freshness or business-data completeness.
 */

export async function executeReadOnlyAgentTask(taskId: string, precomputed?: { toolName: AgentToolName; input: unknown; result: unknown }): Promise<{
  taskId: string;
  status: "verified" | "unresolved";
  sourceStatus: string;
  attempt: number;
}> {
  const task = await getAgentTask(taskId);
  if (!task) throw new Error("Задача повторной проверки не найдена.");
  if (
    task.risk !== "read_only" ||
    !task.tool ||
    !task.verificationSourceId ||
    !Object.prototype.hasOwnProperty.call(TOOL_LABELS, task.tool.name)
  ) {
    throw new Error("Задача не соответствует разрешённому профилю повторной проверки.");
  }
  if (task.status !== "proposed" && task.status !== "failed") {
    throw new Error("Задача не ожидает повторной проверки.");
  }
  if ((task.attempts || 0) >= MAX_AGENT_TASK_ATTEMPTS) {
    throw new Error("Исчерпан лимит автоматических повторных проверок.");
  }

  const running = await transitionAgentTask({
    taskId,
    to: "running",
    actor: "system",
    summary: "Запущена повторная read-only проверка проблемного источника.",
  });

  try {
    // Share one fresh diagnostic result across source IDs returned by the same tool.
    const validatedInput = validateAgentToolInput(task.tool.name, task.tool.input);
    const precomputedMatchesTask = precomputed
      && precomputed.toolName === task.tool.name
      && JSON.stringify(validateAgentToolInput(task.tool.name, precomputed.input)) === JSON.stringify(validatedInput);
    const result = precomputedMatchesTask
      ? precomputed.result
      : await executeAgentTool(task.tool.name, validatedInput);
    const sources = result && typeof result === "object" && Array.isArray((result as { sources?: unknown }).sources)
      ? (result as { sources: unknown[] }).sources
      : [];
    const source = sources.find((item) =>
      item && typeof item === "object" &&
      (item as Record<string, unknown>).id === task.verificationSourceId
    ) as Record<string, unknown> | undefined;
    const sourceStatus = typeof source?.status === "string" ? source.status : "missing";
    const verified = isSourceVerificationSuccessful(sourceStatus);

    if (verified) {
      await transitionAgentTask({
        taskId,
        to: "completed",
        actor: "system",
        summary: `Повторный запрос к источнику ${task.verificationSourceId} успешен: статус ${sourceStatus}. Свежесть и полнота данных этим тестом не подтверждаются.`,
      });
      return { taskId, status: "verified", sourceStatus, attempt: running.attempts || 1 };
    }

    await transitionAgentTask({
      taskId,
      to: "failed",
      actor: "system",
      summary: `Повторный запрос к источнику ${task.verificationSourceId} не подтвердил восстановление: статус ${sourceStatus}.`,
    });
    return { taskId, status: "unresolved", sourceStatus, attempt: running.attempts || 1 };
  } catch {
    await transitionAgentTask({
      taskId,
      to: "failed",
      actor: "system",
      summary: "Повторная read-only проверка завершилась технической ошибкой.",
    });
    return {
      taskId,
      status: "unresolved",
      sourceStatus: "check_failed",
      attempt: running.attempts || 1,
    };
  }
}
