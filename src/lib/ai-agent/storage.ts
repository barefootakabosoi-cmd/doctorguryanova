/**
 * Redis persistence for AI Marketing Director tasks and their audit trail.
 *
 * This module persists task workflow state. Read-only analytics may execute
 * automatically; technical proposals require explicit admin approval and
 * are limited to one-file draft PRs in isolated branches.
 */

import { Redis } from "@upstash/redis";
import { randomUUID } from "crypto";
import type { AgentTask, AgentTaskAuditEntry, AgentTaskProposal, AgentTaskRisk, AgentTaskStatus, AgentTaskToolCall } from "./types";
import { isAgentTaskTransitionAllowed, MAX_AGENT_TASK_ATTEMPTS } from "./types";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";
import { isAllowedTechnicalTargetPath } from "./code-revision";

const TASK_PREFIX = "ai:agent:task:";
const TASK_INDEX = "ai:agent:tasks";
const AUDIT_PREFIX = "ai:agent:audit:";
const TASK_TTL_SECONDS = 60 * 60 * 24 * 90;
const MAX_TASKS = 200;
const MAX_AUDIT_ENTRIES = 100;

function getRedis(): Redis {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) throw new Error("Redis не настроен: отсутствуют KV_REST_API_URL или KV_REST_API_TOKEN.");
  return new Redis({ url, token });
}

function boundedText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${field}: ожидается строка.`);
  const normalized = value.trim();
  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${field}: длина должна быть от 1 до ${maxLength} символов.`);
  }
  if (checkMedicalContent(normalized).blocked) {
    throw new Error(`${field}: текст содержит потенциальные персональные медицинские данные и не может быть сохранён.`);
  }
  return normalized;
}

function parseTask(raw: unknown): AgentTask | null {
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!value || typeof value !== "object" || typeof (value as AgentTask).id !== "string") return null;
    return value as AgentTask;
  } catch {
    return null;
  }
}


export async function createAgentTask(input: {
  title: string;
  description: string;
  rationale: string;
  risk: AgentTaskRisk;
  createdBy: "ai" | "admin" | "system";
  status?: "proposed" | "awaiting_approval";
  tool?: AgentTaskToolCall;
  proposal?: AgentTaskProposal;
  verificationSourceId?: string;
}): Promise<AgentTask> {
  const title = boundedText(input.title, "title", 160);
  const description = boundedText(input.description, "description", 2000);
  const rationale = boundedText(input.rationale, "rationale", 1000);

  if (!["read_only", "internal", "external", "financial", "medical_content"].includes(input.risk)) {
    throw new Error("Недопустимая категория риска.");
  }
  if (input.risk === "medical_content") {
    throw new Error("ИИ не может создавать задачи на написание, редактирование или публикацию медицинского контента.");
  }

  let proposal: AgentTaskProposal | undefined;
  if (input.proposal) {
    if (!["technical_seo", "performance", "accessibility", "analytics"].includes(input.proposal.category)) {
      throw new Error("Недопустимая категория технического предложения.");
    }
    if (!isAllowedTechnicalTargetPath(input.proposal.category, input.proposal.targetPath)) {
      throw new Error("Целевой файл не входит в разрешённую область технических изменений для выбранной категории.");
    }
    if (!Array.isArray(input.proposal.evidence) || input.proposal.evidence.length > 5) {
      throw new Error("В предложении допускается не более пяти ссылок на основания.");
    }
    proposal = {
      category: input.proposal.category,
      targetPath: input.proposal.targetPath,
      changeSummary: boundedText(input.proposal.changeSummary, "changeSummary", 2000),
      expectedImpact: boundedText(input.proposal.expectedImpact, "expectedImpact", 500),
      evidence: input.proposal.evidence.map((item, index) => boundedText(item, `evidence[${index}]`, 300)),
    };
  }

  if (input.verificationSourceId && !/^[a-z0-9:_-]{1,80}$/i.test(input.verificationSourceId)) {
    throw new Error("Недопустимый идентификатор источника для повторной проверки.");
  }
  if (input.verificationSourceId && (!input.tool || input.risk !== "read_only")) {
    throw new Error("Повторная проверка источника требует разрешённого read-only инструмента.");
  }

  if (input.tool) {
    if (input.risk !== "read_only") throw new Error("Инструменты можно прикреплять только к read-only задачам.");
    if (!["get_marketing_overview", "run_seo_audit", "get_conversion_summary"].includes(input.tool.name)) {
      throw new Error("Инструмент не входит в разрешённый список.");
    }
    if (!input.tool.input || !["7d", "30d", "90d"].includes(input.tool.input.period)) {
      throw new Error("Недопустимые параметры read-only инструмента.");
    }
  }

  const status = input.status || "proposed";
  if (status !== "proposed" && status !== "awaiting_approval") {
    throw new Error("Новая задача может иметь только статус proposed или awaiting_approval.");
  }

  const now = new Date().toISOString();
  const task: AgentTask = {
    id: `agent-task-${randomUUID()}`,
    title,
    description,
    rationale,
    risk: input.risk,
    status,
    createdAt: now,
    updatedAt: now,
    createdBy: input.createdBy,
    ...(input.tool ? { tool: input.tool, attempts: 0 } : {}),
    ...(proposal ? { attempts: 0 } : {}),
    ...(proposal ? { proposal } : {}),
    ...(input.verificationSourceId ? { verificationSourceId: input.verificationSourceId } : {}),
    ...(status === "awaiting_approval" ? { approval: { requestedAt: now } } : {}),
  };

  const redis = getRedis();
  const auditKey = `${AUDIT_PREFIX}${task.id}`;
  const createdEntry: AgentTaskAuditEntry = {
    id: randomUUID(), taskId: task.id, event: "created", actor: input.createdBy,
    timestamp: now, summary: "Задача создана.",
  };
  const approvalEntry: AgentTaskAuditEntry | null = status === "awaiting_approval"
    ? {
        id: randomUUID(), taskId: task.id, event: "approval_requested", actor: input.createdBy,
        timestamp: now, summary: "Запрошено подтверждение администратора.",
      }
    : null;

  // Persist task, bounded index, and initial audit entries atomically.
  const createScript = `
    if redis.call("EXISTS", KEYS[1]) == 1 then return 0 end
    redis.call("SET", KEYS[1], ARGV[1], "EX", tonumber(ARGV[2]))
    redis.call("LPUSH", KEYS[2], ARGV[3])
    redis.call("LTRIM", KEYS[2], 0, tonumber(ARGV[4]) - 1)
    redis.call("LPUSH", KEYS[3], ARGV[5])
    if ARGV[6] ~= "" then redis.call("LPUSH", KEYS[3], ARGV[6]) end
    redis.call("LTRIM", KEYS[3], 0, tonumber(ARGV[7]) - 1)
    redis.call("EXPIRE", KEYS[3], tonumber(ARGV[2]))
    return 1
  `;
  const created = Number(await redis.eval(
    createScript,
    [`${TASK_PREFIX}${task.id}`, TASK_INDEX, auditKey],
    [
      JSON.stringify(task),
      String(TASK_TTL_SECONDS),
      task.id,
      String(MAX_TASKS),
      JSON.stringify(createdEntry),
      approvalEntry ? JSON.stringify(approvalEntry) : "",
      String(MAX_AUDIT_ENTRIES),
    ]
  ));
  if (created !== 1) throw new Error("Не удалось атомарно создать задачу.");
  return task;
}

export async function getAgentTask(taskId: string): Promise<AgentTask | null> {
  if (!/^agent-task-[a-f0-9-]{36}$/i.test(taskId)) return null;
  const redis = getRedis();
  return parseTask(await redis.get(`${TASK_PREFIX}${taskId}`));
}

export async function listAgentTasks(): Promise<AgentTask[]> {
  const redis = getRedis();
  const ids = await redis.lrange(TASK_INDEX, 0, MAX_TASKS - 1);
  if (!ids?.length) return [];
  const tasks: AgentTask[] = [];
  for (const id of ids) {
    const task = await getAgentTask(String(id));
    if (task) tasks.push(task);
  }
  return tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function listAgentTaskAudit(taskId: string): Promise<AgentTaskAuditEntry[]> {
  if (!/^agent-task-[a-f0-9-]{36}$/i.test(taskId)) return [];
  const redis = getRedis();
  const entries = await redis.lrange(`${AUDIT_PREFIX}${taskId}`, 0, MAX_AUDIT_ENTRIES - 1);
  return (entries || []).flatMap((raw) => {
    try {
      const value = typeof raw === "string" ? JSON.parse(raw) : raw;
      return value && typeof value.id === "string" ? [value as AgentTaskAuditEntry] : [];
    } catch {
      return [];
    }
  });
}

export async function transitionAgentTask(input: {
  taskId: string;
  to: AgentTaskStatus;
  actor: "admin" | "system";
  actorLabel?: string;
  summary?: string;
}): Promise<AgentTask> {
  const redis = getRedis();
  const key = `${TASK_PREFIX}${input.taskId}`;
  const task = parseTask(await redis.get(key));
  if (!task) throw new Error("Задача не найдена.");

  if (!isAgentTaskTransitionAllowed(task.status, input.to)) {
    throw new Error(`Недопустимый переход задачи: ${task.status} → ${input.to}.`);
  }

  if (input.to === "running") {
    const isReadOnlyTask = task.risk === "read_only" && Boolean(task.tool);
    const isApprovedTechnicalProposal = task.risk === "internal"
      && Boolean(task.proposal)
      && Boolean(task.approval?.approvedAt)
      && (task.status === "approved" || task.status === "failed");
    if (!isReadOnlyTask && !isApprovedTechnicalProposal) {
      throw new Error("Запуск разрешён только для read-only задач или отдельно согласованного технического предложения.");
    }
    if ((task.attempts || 0) >= MAX_AGENT_TASK_ATTEMPTS) {
      throw new Error("Исчерпан лимит автоматических попыток этой задачи.");
    }
  }
  if (input.to === "approved" && task.risk === "medical_content") {
    throw new Error("Задачи медицинского контента запрещены.");
  }

  const previousStatus = task.status;
  const now = new Date().toISOString();
  task.status = input.to;
  task.updatedAt = now;

  let event: AgentTaskAuditEntry["event"];
  switch (input.to) {
    case "approved":
      task.approval = {
        requestedAt: task.approval?.requestedAt || task.createdAt,
        approvedAt: now,
        approvedBy: boundedText(input.actorLabel || "admin", "actorLabel", 100),
        ...(input.summary ? { note: boundedText(input.summary, "summary", 500) } : {}),
      };
      event = "approved";
      break;
    case "running":
      task.attempts = (task.attempts || 0) + 1;
      task.resultSummary = undefined;
      task.errorCode = undefined;
      event = "started";
      break;
    case "completed":
      task.resultSummary = boundedText(input.summary || "Задача завершена.", "summary", 500);
      event = "completed";
      break;
    case "failed":
      task.errorCode = boundedText(input.summary || "EXECUTION_FAILED", "summary", 120);
      event = "failed";
      break;
    case "cancelled": event = "cancelled"; break;
    case "awaiting_approval": event = "approval_requested"; break;
    default: throw new Error("Недопустимый статус задачи.");
  }

  const auditEntry: AgentTaskAuditEntry = {
    id: randomUUID(),
    taskId: task.id,
    event,
    actor: input.actor,
    timestamp: now,
    summary: boundedText(input.summary || `Статус изменён на ${input.to}.`, "summary", 500),
  };

  // Compare-and-set the task and append its audit entry in one Redis operation.
  // Concurrent approve/cancel/start requests cannot overwrite one another.
  const transitionScript = `
    local raw = redis.call("GET", KEYS[1])
    if not raw then return -1 end
    local current = cjson.decode(raw)
    if current.status ~= ARGV[1] then return -2 end
    redis.call("SET", KEYS[1], ARGV[2], "EX", tonumber(ARGV[3]))
    redis.call("LPUSH", KEYS[2], ARGV[4])
    redis.call("LTRIM", KEYS[2], 0, tonumber(ARGV[5]) - 1)
    redis.call("EXPIRE", KEYS[2], tonumber(ARGV[3]))
    return 1
  `;
  const result = Number(await redis.eval(
    transitionScript,
    [key, `${AUDIT_PREFIX}${task.id}`],
    [previousStatus, JSON.stringify(task), String(TASK_TTL_SECONDS), JSON.stringify(auditEntry), String(MAX_AUDIT_ENTRIES)]
  ));

  if (result === -1) throw new Error("Задача не найдена.");
  if (result === -2) throw new Error("Задача уже была изменена другим запросом. Обновите список и повторите действие.");
  if (result !== 1) throw new Error("Не удалось атомарно сохранить переход задачи.");

  return task;
}
