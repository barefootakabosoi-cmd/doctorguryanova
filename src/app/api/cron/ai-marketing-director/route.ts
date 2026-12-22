import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual, randomUUID } from "node:crypto";
import { Redis } from "@upstash/redis";
import { executeReadOnlyAgentTask, executeReadOnlyAgentTool } from "@/lib/ai-agent/executor";
import { executeAgentTool } from "@/lib/ai-agent/tools";
import { createAgentTask, getAgentTask, transitionAgentTask } from "@/lib/ai-agent/storage";
import { MAX_AGENT_TASK_ATTEMPTS } from "@/lib/ai-agent/types";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { selectCriticalSeoIssues } from "@/lib/ai-agent/seo-issue-selection";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DAILY_RUN_TTL_SECONDS = 60 * 60 * 36;
const SOURCE_ALERT_TTL_SECONDS = 60 * 60 * 24 * 90;
const RUN_HISTORY_KEY = "ai:agent:runs";
const RUN_HISTORY_LIMIT = 50;
const SEO_ISSUE_TTL_SECONDS = 60 * 60 * 24 * 90;
const DAILY_TOOLS = [
  "get_marketing_overview",
  "run_seo_audit",
  "get_conversion_summary",
] as const;

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const authorization = req.headers.get("authorization") || "";
  const supplied = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  const expectedBuffer = Buffer.from(secret);
  const suppliedBuffer = Buffer.from(supplied);

  return suppliedBuffer.length === expectedBuffer.length
    && timingSafeEqual(suppliedBuffer, expectedBuffer);
}

function getRedis(): Redis | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return new Redis({ url, token });
}

function getProblemSources(result: unknown): Array<{ id: string; label: string; status: string }> {
  if (!result || typeof result !== "object" || !Array.isArray((result as { sources?: unknown }).sources)) {
    return [];
  }
  return ((result as { sources: unknown[] }).sources).flatMap(source => {
    if (!source || typeof source !== "object") return [];
    const value = source as Record<string, unknown>;
    if (
      typeof value.id !== "string" ||
      typeof value.label !== "string" ||
      (value.status !== "error" && value.status !== "partial")
    ) return [];
    return [{ id: value.id.slice(0, 80), label: value.label.slice(0, 120), status: value.status }];
  });
}

async function createSeoIssueTasks(redis: Redis, result: unknown, runId: string): Promise<{ created: number; failed: number }> {
  const issues = selectCriticalSeoIssues(result);

  let createdCount = 0;
  let failedCount = 0;
  for (const issue of issues) {
    const fingerprint = createHash("sha256").update(issue.id).digest("hex");
    const key = "ai:agent:seo-issue:" + fingerprint;
    const lockKey = key + ":lock";
    const existingId = await redis.get<string>(key);
    if (typeof existingId === "string" && /^agent-task-[a-f0-9-]{36}$/i.test(existingId)) {
      const existing = await getAgentTask(existingId);
      if (existing) continue;
      await redis.del(key);
    } else if (existingId) {
      await redis.del(key);
    }

    const claimed = await redis.set(lockKey, runId, { nx: true, ex: 60 * 5 });
    if (!claimed) continue;
    try {
      const task = await createAgentTask({
        title: ("SEO " + (issue.severity === "critical" ? "критично" : "высокий приоритет") + ": " + issue.title).slice(0, 160),
        description: [
          "Страница: " + issue.url,
          issue.description,
          "Рекомендуемое действие: " + issue.recommendation,
        ].join("\n\n").slice(0, 2000),
        rationale: "Автоматически создано ежедневным SEO-аудитом по обнаруженной критической или высокой проблеме. Это внутренняя задача на проверку; сайт автоматически не изменяется.",
        risk: "internal",
        createdBy: "system",
        status: "proposed",
      });
      await redis.set(key, task.id, { ex: SEO_ISSUE_TTL_SECONDS });
      createdCount++;
    } catch {
      // Keep processing other findings, but report incomplete task persistence.
      failedCount++;
    } finally {
      await redis.eval(
        'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end',
        [lockKey],
        [runId],
      ).catch(() => {});
    }
  }
  return { created: createdCount, failed: failedCount };
}

async function processSourceIssue(
  redis: Redis,
  source: { id: string; label: string; status: string },
  runId: string,
  toolName: typeof DAILY_TOOLS[number],
  verificationResult: unknown,
): Promise<{
  taskId?: string;
  outcome: "created_and_verified" | "created_unresolved" | "retried_verified" | "retried_unresolved" | "manual_review" | "skipped" | "failed";
  attempt?: number;
  sourceStatus?: string;
}> {
  const safeId = createHash("sha256").update(source.id).digest("hex");
  const key = `ai:agent:alert:source:${safeId}`;
  const legacyKey = `ai:agent:alert:source:${source.id.replace(/[^a-z0-9_-]/gi, "_")}`;
  let existingId = await redis.get<string>(key);
  if (!existingId && legacyKey !== key) {
    const legacyId = await redis.get<string>(legacyKey);
    if (legacyId) {
      existingId = legacyId;
      await redis.set(key, legacyId, { ex: SOURCE_ALERT_TTL_SECONDS });
      await redis.del(legacyKey);
    }
  }

  if (existingId && typeof existingId === "string" && /^agent-task-[a-f0-9-]{36}$/i.test(existingId)) {
    const existing = await getAgentTask(existingId);
    if (!existing || existing.status === "completed") {
      // A completed incident that reappears is a new incident, not a duplicate.
      await redis.del(key);
      return processSourceIssue(redis, source, runId, toolName, verificationResult);
    }
    // Never reuse an incident task created for a different tool/input.
    // The verification result is shared only within an identical diagnostic request.
    const expectedInput = { period: "30d" };
    if (
      existing.tool?.name !== toolName ||
      JSON.stringify(existing.tool?.input) !== JSON.stringify(expectedInput)
    ) {
      await redis.del(key);
      return processSourceIssue(redis, source, runId, toolName, verificationResult);
    }
    let current = existing;
    if (current.status === "running" && Date.now() - new Date(current.updatedAt).getTime() > 2 * 60 * 60 * 1000) {
      await transitionAgentTask({
        taskId: current.id,
        to: "failed",
        actor: "system",
        summary: "Прерванный мониторинг восстановлен; разрешена повторная read-only проверка.",
      });
      current = (await getAgentTask(current.id)) || current;
    }
    if (current.status === "failed" && (current.attempts || 0) >= MAX_AGENT_TASK_ATTEMPTS) {
      return { taskId: current.id, outcome: "manual_review", attempt: current.attempts || 0 };
    }
    if ((current.status === "failed" || current.status === "proposed") && (current.attempts || 0) < MAX_AGENT_TASK_ATTEMPTS) {
      const verification = await executeReadOnlyAgentTask(current.id, { toolName, input: { period: "30d" }, result: verificationResult });
      return {
        taskId: current.id,
        outcome: verification.status === "verified" ? "retried_verified" : "retried_unresolved",
        attempt: verification.attempt,
        sourceStatus: verification.sourceStatus,
      };
    }
    return { taskId: current.id, outcome: "skipped", attempt: current.attempts || 0 };
  }

  // Remove legacy/stale placeholder values from the previous monitor version.
  if (existingId) await redis.del(key);
  const lockKey = `${key}:lock`;
  const claimed = await redis.set(lockKey, runId, { nx: true, ex: 60 * 5 });
  if (!claimed) return { outcome: "skipped" };

  try {
    const task = await createAgentTask({
      title: `Проверить источник данных: ${source.label}`.slice(0, 160),
      description: `Мониторинг обнаружил статус «${source.status}» у источника «${source.label}». Разрешённое действие: повторно запросить данные и проверить, восстановился ли источник.`,
      rationale: "Задача автоматически создана по результатам мониторинга. Выполняется только повторная read-only диагностика; сайт, реклама и внешние сервисы не изменяются.",
      risk: "read_only",
      createdBy: "system",
      tool: { name: toolName, input: { period: "30d" } },
      verificationSourceId: source.id,
    });

    await redis.set(key, task.id, { ex: SOURCE_ALERT_TTL_SECONDS });
    const verification = await executeReadOnlyAgentTask(task.id, { toolName, input: { period: "30d" }, result: verificationResult });
    return {
      taskId: task.id,
      outcome: verification.status === "verified" ? "created_and_verified" : "created_unresolved",
      attempt: verification.attempt,
      sourceStatus: verification.sourceStatus,
    };
  } catch {
    return { outcome: "failed" };
  } finally {
    await redis.eval(
      'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end',
      [lockKey],
      [runId],
    ).catch(() => {});
  }
}
/**
 * Protected daily read-only scan.
 * This route is intentionally not scheduled in vercel.json until CRON_SECRET
 * and the production schedule have been explicitly configured.
 */
async function runDailyCycle(trigger: "manual" | "cron") {

  const redis = getRedis();
  if (!redis) {
    return NextResponse.json({ error: "Task storage is not configured." }, { status: 503 });
  }

  const day = new Date().toISOString().slice(0, 10);
  const runId = randomUUID();
  const startedAt = new Date().toISOString();
  const dedupeKey = `ai:agent:cron:daily:${day}`;
  const lockValue = JSON.stringify({ runId, startedAt });

  try {
    // Claim the UTC-day slot before any analytics call. If a previous process
    // died while holding the slot, recover it after two hours using compare-delete.
    let claimed = await redis.set(dedupeKey, lockValue, {
      nx: true,
      ex: DAILY_RUN_TTL_SECONDS,
    });

    if (!claimed) {
      const existingValue = await redis.get<string>(dedupeKey);
      let staleLock = false;
      if (typeof existingValue === "string") {
        try {
          const parsed = JSON.parse(existingValue) as { runId?: unknown; startedAt?: unknown };
          const timestamp = typeof parsed.startedAt === "string" ? Date.parse(parsed.startedAt) : NaN;
          staleLock = typeof parsed.runId === "string" && Number.isFinite(timestamp)
            && Date.now() - timestamp > 2 * 60 * 60 * 1000;
        } catch {
          // Legacy UUID-only locks are left to expire; do not guess their age.
        }
      }

      if (staleLock) {
        const deleted = Number(await redis.eval(
          'if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) else return 0 end',
          [dedupeKey],
          [existingValue as string],
        ));
        if (deleted === 1) {
          claimed = await redis.set(dedupeKey, lockValue, {
            nx: true,
            ex: DAILY_RUN_TTL_SECONDS,
          });
        }
      }
    }

    if (!claimed) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "A daily marketing scan has already been claimed for this UTC date.",
        date: day,
      });
    }
  } catch {
    // Fail closed: never run analytics if the deduplication claim cannot persist.
    return NextResponse.json({ error: "Could not claim the daily run safely." }, { status: 503 });
  }
  const results: Array<{ tool: string; status: "completed" | "failed"; taskId?: string }> = [];
  let alertsCreated = 0;
  let seoIssueTasksCreated = 0;
  let seoIssueTaskCreationFailed = false;
  const sourceTasks: Array<{ sourceId: string; taskId?: string; outcome: string; attempt?: number; sourceStatus?: string }> = [];

  for (const tool of DAILY_TOOLS) {
    try {
      const result = await executeReadOnlyAgentTool(tool, { period: "30d" });
      results.push({ tool, status: "completed", taskId: result.taskId });

      if (tool === "run_seo_audit") {
        try {
          const taskCreation = await createSeoIssueTasks(redis, result.result, runId);
          seoIssueTasksCreated += taskCreation.created;
          if (taskCreation.failed > 0) seoIssueTaskCreationFailed = true;
        } catch {
          // Preserve the successful audit but mark the cycle as requiring attention.
          seoIssueTaskCreationFailed = true;
        }
      }

      const problemSources = getProblemSources(result.result);
      let verificationResult: unknown = { sources: [] };
      if (problemSources.length > 0) {
        try {
          // One second read-only request per tool is shared by every affected source ID.
          // This avoids repeating identical conversion/overview/SEO requests for each source.
          verificationResult = await executeAgentTool(tool, { period: "30d" });
        } catch {
          // Keep a deterministic failed result; do not fan out duplicate retries.
          verificationResult = { sources: [] };
        }
      }

      for (const source of problemSources) {
        try {
          const outcome = await processSourceIssue(redis, source, runId, tool, verificationResult);
          if (outcome.outcome === "created_and_verified" || outcome.outcome === "created_unresolved") alertsCreated++;
          sourceTasks.push({ sourceId: source.id, ...outcome });
        } catch {
          // A failed alert/recheck must not expose source payloads or stop other checks.
          sourceTasks.push({ sourceId: source.id, outcome: "failed" });
        }
      }
    } catch {
      // Do not return or log provider payloads, task text, or source data here.
      results.push({ tool, status: "failed" });
    }
  }

  const unresolvedSourceTasks = sourceTasks.filter(item =>
    item.outcome === "created_unresolved" ||
    item.outcome === "retried_unresolved" ||
    item.outcome === "manual_review" ||
    item.outcome === "failed"
  );

  const verifiedSourceCount = sourceTasks.filter(item =>
    item.outcome === "created_and_verified" || item.outcome === "retried_verified"
  ).length;
  const runRecord = {
    id: runId,
    date: day,
    startedAt,
    finishedAt: new Date().toISOString(),
    trigger,
    status: results.every(result => result.status === "completed") && unresolvedSourceTasks.length === 0 && !seoIssueTaskCreationFailed
      ? "completed" as const
      : "attention_required" as const,
    checks: results.map(item => ({ tool: item.tool, status: item.status })),
    alertsCreated,
    seoIssueTasksCreated,
    seoIssueTaskCreationFailed,
    verifiedSourceCount,
    unresolvedSourceTaskCount: unresolvedSourceTasks.length,
    executionScope: "read_only" as const,
  };
  let historySaved = false;
  try {
    await redis.lpush(RUN_HISTORY_KEY, JSON.stringify(runRecord));
    await redis.ltrim(RUN_HISTORY_KEY, 0, RUN_HISTORY_LIMIT - 1);
    await redis.expire(RUN_HISTORY_KEY, SOURCE_ALERT_TTL_SECONDS);
    historySaved = true;
  } catch {
    // Surface missing run history instead of silently reporting a fully successful cycle.
  }

  return NextResponse.json({
    ok: runRecord.status === "completed" && historySaved,
    historySaved,
    unresolvedSourceTaskCount: unresolvedSourceTasks.length,
    date: day,
    runId,
    results,
    alertsCreated,
    seoIssueTasksCreated,
    seoIssueTaskCreationFailed,
    verifiedSourceCount,
    sourceTasks,
    maxVerificationAttempts: MAX_AGENT_TASK_ATTEMPTS,
    sourceIncidentRetentionDays: 90,
    executionScope: "read_only",
    externalActionsEnabled: false,
  });
}

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  }
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runDailyCycle("cron");
}

// Authenticated admin trigger for safe preview testing before any production schedule is enabled.
export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return runDailyCycle("manual");
}
