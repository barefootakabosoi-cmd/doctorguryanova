/**
 * Executes only registered read-only analytics tools.
 * Every execution is represented by a task and an audit trail.
 * No external, financial, publishing, or website-mutating tool can enter here.
 */
import type { AgentToolName } from "./types";
import { createAgentTask, transitionAgentTask } from "./storage";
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
